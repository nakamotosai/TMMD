//! Per-document compare-and-write. No process-global path -> last read cache:
//! a watcher, a second tab or a late read cannot endorse an older draft.
use super::{
    cage_key, decode_bytes, encode_text, ext_hint, is_openable, resolve_nearest, strip_leading_bom,
    TextEncoding, MAX_BYTES,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, MutexGuard,
    },
};

static SERIAL: Mutex<()> = Mutex::new(());
static NEXT: AtomicU64 = AtomicU64::new(0);
pub(crate) fn lock() -> Result<MutexGuard<'static, ()>, String> {
    SERIAL.lock().map_err(|_| "WRITE_BUSY".to_string())
}
pub(crate) fn unique_id() -> String {
    format!(
        "{}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}
pub(crate) fn validate_name(path: &Path) -> Result<(), String> {
    if !is_openable(path) {
        return Err(format!("仅支持 {} 文件", ext_hint()));
    }
    Ok(())
}
fn bytes_of(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let f = match fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("读取失败: {e}")),
    };
    let m = f.metadata().map_err(|e| e.to_string())?;
    if !m.is_file() {
        return Err("不是文件".into());
    }
    if m.len() > MAX_BYTES {
        return Err("文件过大(超过 8MB)".into());
    }
    let mut buf = Vec::with_capacity(m.len() as usize);
    f.take(MAX_BYTES + 1)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取失败: {e}"))?;
    if buf.len() as u64 > MAX_BYTES {
        return Err("文件过大(超过 8MB)".into());
    }
    Ok(Some(buf))
}
fn version(b: &[u8]) -> String {
    format!("{:x}", Sha256::digest(b))
}
pub(crate) fn revision(path: &Path) -> Result<Option<String>, String> {
    Ok(bytes_of(path)?.map(|b| version(&b)))
}
pub(crate) fn verify(path: &Path, expected: Option<&str>) -> Result<(), String> {
    let Some(token) = expected else {
        return Err(format!("CONFLICT|{}", cage_key(path)));
    };
    if revision(path)?.as_deref() != Some(token) {
        return Err(format!("CONFLICT|{}", cage_key(path)));
    }
    Ok(())
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FileFormat {
    pub encoding: String,
    pub crlf: bool,
}
impl FileFormat {
    fn style(enc: TextEncoding, raw: &str) -> Self {
        let count = raw.matches('\n').count();
        Self {
            encoding: match enc {
                TextEncoding::Utf8 => "UTF-8",
                TextEncoding::Utf8Bom => "UTF-8 BOM",
                TextEncoding::Utf16Le => "UTF-16 LE",
                TextEncoding::Utf16Be => "UTF-16 BE",
                TextEncoding::Gb18030 => "GB18030",
            }
            .to_owned(),
            crlf: count != 0 && raw.matches("\r\n").count() * 2 >= count,
        }
    }
    fn encoding(&self) -> Result<TextEncoding, String> {
        Ok(match self.encoding.as_str() {
            "UTF-8 BOM" => TextEncoding::Utf8Bom,
            "UTF-16 LE" => TextEncoding::Utf16Le,
            "UTF-16 BE" => TextEncoding::Utf16Be,
            "GB18030" => TextEncoding::Gb18030,
            "UTF-8" => TextEncoding::Utf8,
            _ => return Err("ENCODING_LOSS".into()),
        })
    }
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    pub revision: String,
    pub format: FileFormat,
}
#[derive(Debug, Serialize)]
pub(crate) struct Snapshot {
    pub raw: String,
    #[serde(flatten)]
    pub stamp: Receipt,
}
fn snapshot(bytes: &[u8]) -> Snapshot {
    let (raw, enc) = decode_bytes(bytes);
    Snapshot {
        stamp: Receipt {
            revision: version(bytes),
            format: FileFormat::style(enc, &raw),
        },
        raw,
    }
}
pub(crate) fn read(path: &Path) -> Result<Snapshot, String> {
    validate_name(path)?;
    let bytes = bytes_of(path)?.ok_or_else(|| "DOC_MISSING".to_string())?;
    Ok(snapshot(&bytes))
}
pub(crate) fn read_ipc(
    path: &Path,
    with_version: Option<bool>,
) -> Result<serde_json::Value, String> {
    let d = read(path)?;
    if with_version == Some(true) {
        serde_json::to_value(d).map_err(|e| e.to_string())
    } else {
        Ok(serde_json::Value::String(d.raw))
    }
}
pub(crate) struct Temp(pub PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
pub(crate) fn temporary(path: &Path, suffix: &str) -> Result<Temp, String> {
    let parent = path.parent().ok_or_else(|| "无父目录".to_string())?;
    Ok(Temp(parent.join(format!(".tmmd-{}-{suffix}", unique_id()))))
}
pub(crate) fn replace(
    path: &Path,
    bytes: &[u8],
    expected: Option<&str>,
    create: bool,
) -> Result<(), String> {
    let temp = temporary(path, "writing")?;
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp.0)
        .map_err(|e| format!("写临时文件失败: {e}"))?;
    f.write_all(bytes)
        .and_then(|_| f.sync_all())
        .map_err(|e| format!("写临时文件失败: {e}"))?;
    drop(f);
    if create {
        // Use a no-clobber publish, unlike rename which replaces an existing target.
        publish_new(&temp.0, path)?;
    } else {
        if expected.is_some() {
            verify(path, expected)?
        }
        fs::rename(&temp.0, path).map_err(|e| format!("替换文件失败: {e}"))?;
    }
    Ok(())
}
pub(crate) fn publish_new(src: &Path, dst: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn MoveFileW(from: *const u16, to: *const u16) -> i32;
        }
        let wide = |p: &Path| {
            p.as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect::<Vec<_>>()
        };
        let a = wide(src);
        let b = wide(dst);
        // Windows MoveFileW does not replace an existing target, including on FAT.
        if unsafe { MoveFileW(a.as_ptr(), b.as_ptr()) } == 0 {
            return Err(format!("替换文件失败: {}", std::io::Error::last_os_error()));
        }
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(src, dst).map_err(|e| format!("替换文件失败: {e}"))?;
        fs::remove_file(src).map_err(|e| format!("替换文件失败: {e}"))?;
    }
    Ok(())
}
fn encode_checked(body: &str, style: &FileFormat) -> Result<Vec<u8>, String> {
    let lf = strip_leading_bom(body.replace("\r\n", "\n"));
    let normalized = if style.crlf {
        lf.replace('\n', "\r\n")
    } else {
        lf
    };
    let enc = style.encoding()?;
    let b = encode_text(&normalized, enc);
    if b.len() as u64 > MAX_BYTES {
        return Err("内容过大(超过 8MB)".into());
    }
    let (back, observed) = decode_bytes(&b);
    if back != normalized || (observed != enc && !(enc == TextEncoding::Gb18030 && b.is_ascii())) {
        return Err("ENCODING_LOSS".into());
    }
    Ok(b)
}
pub(crate) fn save(
    path: &Path,
    content: &str,
    expected: Option<&str>,
    source: Option<&str>,
    format: Option<FileFormat>,
) -> Result<Receipt, String> {
    let _guard = lock()?;
    validate_name(path)?;
    let copy = source.is_some();
    if let Some(s) = source {
        if cage_key(&resolve_nearest(Path::new(s))?) == cage_key(path) {
            return Err("SAME_PATH".into());
        }
    }
    let old = bytes_of(path)?;
    match (&old, expected) {
        (None, None) if copy => {}
        (Some(bytes), Some(was)) if version(bytes) == was => {}
        _ => return Err(format!("CONFLICT|{}", cage_key(path))),
    }
    // Source format belongs to the draft, not an unrelated prior resident at a reused path.
    let prior = old.as_deref().map(snapshot);
    if !copy {
        if let (Some(input), Some(decoded)) = (old.as_ref(), prior.as_ref()) {
            if &encode_text(&decoded.raw, decoded.stamp.format.encoding()?) != input {
                return Err("ENCODING_LOSS".into());
            }
        }
    }
    let style = format
        .or_else(|| prior.map(|p| p.stamp.format))
        .unwrap_or_else(|| FileFormat::style(TextEncoding::Utf8, content));
    let bytes = encode_checked(content, &style)?;
    replace(path, &bytes, expected, old.is_none())?;
    let receipt = Receipt {
        revision: version(&bytes),
        format: style,
    };
    if revision(path)?.as_deref() != Some(&receipt.revision) {
        return Err(format!("CONFLICT|{}", cage_key(path)));
    }
    Ok(receipt)
}
pub(crate) fn create(path: &Path, content: &str) -> Result<(), String> {
    let _guard = lock()?;
    validate_name(path)?;
    if path.try_exists().map_err(|e| e.to_string())? {
        return Err("DUPLICATE_NAME".into());
    }
    if let Some(d) = path.parent() {
        fs::create_dir_all(d).map_err(|e| format!("创建目录失败: {e}"))?
    }
    let bytes = encode_checked(content, &FileFormat::style(TextEncoding::Utf8, content))?;
    replace(path, &bytes, None, true)
}
pub(crate) fn rename(from: &Path, to: &Path, expected: Option<&str>) -> Result<(), String> {
    let _guard = lock()?;
    validate_name(from)?;
    validate_name(to)?;
    if to.try_exists().map_err(|e| e.to_string())? {
        return Err("DUPLICATE_NAME".into());
    }
    if let Some(d) = to.parent() {
        fs::create_dir_all(d).map_err(|e| format!("创建目录失败: {e}"))?
    }
    verify(from, expected)?;
    publish_new(from, to)
}
pub(crate) fn copy_next_to(
    path: &Path,
    content: &str,
    format: Option<FileFormat>,
) -> Result<serde_json::Value, String> {
    validate_name(path)?;
    let _guard = lock()?;
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().unwrap_or_default().to_string_lossy();
    let style = format.unwrap_or_else(|| FileFormat::style(TextEncoding::Utf8, content));
    let bytes = encode_checked(content, &style)?;
    for index in 1..=999 {
        let target = path.with_file_name(format!("{stem} (copy-{index:02}).{ext}"));
        if target.try_exists().map_err(|e| e.to_string())? {
            continue;
        }
        replace(&target, &bytes, None, true)?;
        let back = read(&target)?;
        if back.stamp.revision != version(&bytes) {
            return Err("COPY_VERIFY_FAILED".into());
        }
        return Ok(serde_json::json!({"path":target.to_string_lossy(),"snapshot":back}));
    }
    Err("DUPLICATE_NAME".into())
}
pub(crate) fn vacant_export(path: &Path) -> Result<PathBuf, String> {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().unwrap_or_default().to_string_lossy();
    for n in 0..=999 {
        let p = if n == 0 {
            path.to_path_buf()
        } else {
            path.with_file_name(format!("{stem} ({n}).{ext}"))
        };
        if !p.try_exists().map_err(|e| e.to_string())? {
            return Ok(p);
        }
    }
    Err("DUPLICATE_NAME".into())
}
