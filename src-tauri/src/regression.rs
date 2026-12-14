//! Every test owns a new OS temp folder. Never uses AppData, picker, launcher or Recycle Bin.
use super::*;
use document_io as io;
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("tmmd-fixture-{}", io::unique_id()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
    fn path(&self, n: &str) -> PathBuf {
        self.0.join(n)
    }
    fn put(&self, n: &str, b: impl AsRef<[u8]>) -> PathBuf {
        let p = self.path(n);
        fs::write(&p, b).unwrap();
        p
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        if self.0.parent() == Some(std::env::temp_dir().as_path())
            && self
                .0
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("tmmd-fixture-")
        {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}
#[test]
fn roundtrip_encodings_and_newlines() {
    let fixture = Fixture::new();
    let mut encodings = vec![
        TextEncoding::Utf8,
        TextEncoding::Utf8Bom,
        TextEncoding::Utf16Le,
        TextEncoding::Utf16Be,
    ];
    if cfg!(windows) {
        encodings.push(TextEncoding::Gb18030)
    }
    for (i, e) in encodings.iter().enumerate() {
        for nl in ["\r\n", "\n"] {
            let s = format!("# 旅日{nl}朝の湖{nl}𠮷野と雪 🏔{nl}");
            let bytes = encode_text(&s, *e);
            let path = fixture.put(&format!("文稿{i}.md"), &bytes);
            let before = io::read(&path).unwrap();
            assert_eq!(before.raw, s);
            assert_eq!(before.stamp.format.crlf, nl == "\r\n");
            let receipt = io::save(
                &path,
                &s.replace("\r\n", "\n"),
                Some(&before.stamp.revision),
                None,
                Some(before.stamp.format),
            )
            .unwrap();
            assert_eq!(fs::read(&path).unwrap(), bytes);
            assert_eq!(receipt.revision, before.stamp.revision);
        }
    }
}
#[test]
fn old_receipt_does_not_overwrite_same_size_new_content_after_other_read() {
    let f = Fixture::new();
    let p = f.put("n.md", "AAA");
    let a = io::read(&p).unwrap();
    fs::write(&p, "BBB").unwrap();
    let b = io::read(&p).unwrap();
    assert_ne!(a.stamp.revision, b.stamp.revision);
    assert!(io::save(&p, "CCC", Some(&a.stamp.revision), None, None)
        .unwrap_err()
        .starts_with("CONFLICT|"));
    assert_eq!(fs::read_to_string(p).unwrap(), "BBB");
}
#[test]
fn rename_does_not_launder_a_changed_baseline() {
    let f = Fixture::new();
    let p = f.put("a.md", "orig");
    let next = f.path("b.md");
    let a = io::read(&p).unwrap();
    fs::write(&p, "different").unwrap();
    assert!(io::rename(&p, &next, Some(&a.stamp.revision)).is_err());
    assert!(!next.exists());
    let disk = io::read(&p).unwrap();
    io::rename(&p, &next, Some(&disk.stamp.revision)).unwrap();
    assert!(io::save(&next, "orig", Some(&a.stamp.revision), None, None).is_err());
    assert_eq!(fs::read_to_string(&next).unwrap(), "different");
    assert!(io::save(&p, "old", Some(&a.stamp.revision), None, None).is_err());
    assert!(!p.exists());
}
#[test]
fn moved_and_reused_name_preserve_current_encoding() {
    let f = Fixture::new();
    let p = f.put("曲.md", encode_text("字幕", TextEncoding::Utf16Le));
    let a = io::read(&p).unwrap();
    let q = f.path("新曲.md");
    io::rename(&p, &q, Some(&a.stamp.revision)).unwrap();
    io::save(&q, "字幕1", Some(&a.stamp.revision), None, None).unwrap();
    assert_eq!(
        decode_bytes(&fs::read(&q).unwrap()).1,
        TextEncoding::Utf16Le
    );
    io::create(&p, "UTF8").unwrap();
    let b = io::read(&p).unwrap();
    io::save(&p, "こんにちは", Some(&b.stamp.revision), None, None).unwrap();
    assert_eq!(fs::read_to_string(&p).unwrap(), "こんにちは");
}
#[test]
fn real_byte_limit_includes_bom_and_crlf() {
    let f = Fixture::new();
    let p = f.put("b.md", encode_text("a\r\n", TextEncoding::Utf16Le));
    let a = io::read(&p).unwrap();
    let mut max = "a".repeat((MAX_BYTES as usize / 2) - 1);
    let r = io::save(&p, &max, Some(&a.stamp.revision), None, None).unwrap();
    assert_eq!(fs::metadata(&p).unwrap().len(), MAX_BYTES);
    assert_eq!(io::read(&p).unwrap().raw, max);
    max.push('a');
    assert!(io::save(&p, &max, Some(&r.revision), None, None).is_err());
    assert_eq!(io::revision(&p).unwrap(), Some(r.revision));
}
#[test]
fn create_saveas_and_invalid_names_never_clobber() {
    let f = Fixture::new();
    let p = f.put("a.md", "a");
    let src = p.to_string_lossy();
    let q = f.put("b.md", "b");
    assert!(io::create(&f.path("无后缀"), "a").is_err());
    assert!(io::create(&q, "a").is_err());
    assert!(io::save(&p, "x", None, Some(&src), None).is_err());
    assert!(io::save(&q, "x", None, Some(&src), None).is_err());
    let rev = io::revision(&q).unwrap();
    io::save(&q, "z", rev.as_deref(), Some(&src), None).unwrap();
    assert_eq!(fs::read_to_string(&p).unwrap(), "a");
    assert_eq!(fs::read_to_string(&q).unwrap(), "z");
}
#[test]
fn copy_conflict_keeps_both_and_does_not_overwrite_existing_copy() {
    let f = Fixture::new();
    let p = f.put("a.md", "on disk");
    let q = f.put("a (copy-01).md", "keep");
    let res = io::copy_next_to(&p, "我的草稿", None).unwrap();
    assert_eq!(res["snapshot"]["raw"], "我的草稿");
    assert_eq!(fs::read_to_string(&p).unwrap(), "on disk");
    assert_eq!(fs::read_to_string(q).unwrap(), "keep");
    assert_eq!(
        fs::read_to_string(f.path("a (copy-02).md")).unwrap(),
        "我的草稿"
    );
}
#[test]
fn export_preserves_previous_file_and_rejects_truncated_output() {
    let f = Fixture::new();
    let old = f.put("日本 #1.html", "old");
    let out = export_file(old.to_string_lossy().into_owned(), "complete".into()).unwrap();
    assert_eq!(fs::read_to_string(old).unwrap(), "old");
    assert_eq!(fs::read_to_string(out).unwrap(), "complete");
    let p = f.put("original.pdf", "%PDF-1.4\nshort");
    assert!(!has_pdf_magic(&p.to_string_lossy()));
    assert!(tauri::Url::from_file_path(&p).unwrap().fragment().is_none());
}
#[test]
fn search_late_title_beats_1200_earlier_hits() {
    let f = Fixture::new();
    for n in 0..151 {
        f.put(&format!("a{n}.md"), "seed\n".repeat(8));
    }
    f.put("seed.md", "# seed");
    f.put("seed notes.md", "nothing");
    f.put(
        "utf16.md",
        encode_text("开头\n河口湖", TextEncoding::Utf16Le),
    );
    let run = |s: &str| {
        let mut results = SearchPool {
            cap: 200,
            ..Default::default()
        };
        results.visit(&f.0, &f.0, s, 0);
        results.compact();
        results.hits
    };
    let hits = run("seed");
    assert_eq!(hits.len(), 200);
    assert_eq!(hits[0].rel, "seed.md");
    assert!(hits.iter().any(|h| h.rel == "seed notes.md"));
    let hits = run("河口湖");
    assert_eq!(hits[0].line, 2);
}
#[test]
fn update_due_on_expiry_change_force_and_clock_reset() {
    let check =
        |last, now, previous, force| should_check_update(previous, Some(last), "2.0.0", now, force);
    assert!(!check(10, 10 + 86399, Some("2.0.0"), false));
    assert!(check(10, 10 + 86400, Some("2.0.0"), false));
    assert!(check(10, 11, Some("1.9.9"), false));
    assert!(check(10, 11, Some("2.0.0"), true));
    assert!(check(10, 5, Some("2.0.0"), false));
    assert!(!is_newer("2.0.0-rc.2", "2.0.0-rc.10"));
}
#[test]
fn concurrent_saves_from_same_snapshot_one_wins() {
    let f = Fixture::new();
    let p = f.put("a.md", "start");
    let rev = io::revision(&p).unwrap().unwrap();
    let attempts: Vec<_> = ["first", "second"]
        .map(|txt| {
            let file = p.clone();
            let r = rev.clone();
            std::thread::spawn(move || io::save(&file, txt, Some(&r), None, None))
        })
        .into_iter()
        .collect();
    let results: Vec<_> = attempts.into_iter().map(|t| t.join().unwrap()).collect();
    assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
    assert_eq!(fs::read_dir(&f.0).unwrap().count(), 1);
}

#[test]
fn startup_queue_preserves_early_and_ready_activations() {
    let d = Fixture::new();
    let q = StartupPending::default();
    let docs = queued_documents(
        ["春天.md", "native.exe", "二.txt", "--option", "春天.md"].map(String::from),
        &d.0,
    );
    assert_eq!(docs.len(), 2);
    assert!(q.accept(docs).is_empty());
    assert!(q.accept(vec!["early.md".into()]).is_empty());
    let drained = q.ready();
    assert_eq!(drained.len(), 3);
    assert!(drained[0].ends_with("春天.md"));
    assert!(q.ready().is_empty());
    assert_eq!(q.accept(vec!["late.md".into()]), vec!["late.md"]);
}
#[test]
fn roots_preserve_offline_backup_and_invalid_data() {
    let d = Fixture::new();
    let p = d.path("roots.json");
    let off = RootMeta {
        id: "one".into(),
        name: "Offline".into(),
        path: d.path("missing").display().to_string(),
    };
    let on = RootMeta {
        id: "two".into(),
        name: "Online".into(),
        path: d.0.display().to_string(),
    };
    save_roots_file(&p, std::slice::from_ref(&off)).unwrap();
    save_roots_file(&p, &[off.clone(), on]).unwrap();
    assert_eq!(read_roots_file(&p).unwrap().len(), 2);
    let bak = p.with_extension("json.bak");
    assert_eq!(read_roots_file(&bak).unwrap()[0].path, off.path);
    assert!(save_roots_file(&p, &[]).is_err());
    fs::write(&p, b"{oops").unwrap();
    assert!(read_roots_file(&p).is_err());
    assert!(save_roots_file(&p, &[off]).is_err());
    assert_eq!(fs::read(&p).unwrap(), b"{oops");
    assert_eq!(read_roots_file(&bak).unwrap().len(), 1);
}
#[test]
fn real_commands_round_trip_unicode_receipts_and_moved_files() {
    let d = Fixture::new();
    let root = d.0.to_string_lossy().into_owned();
    let rel = "雨の朝 ☕.md".to_owned();
    create_file(
        root.clone(),
        rel.clone(),
        Some("🐧 春天\r\nいち".to_owned()),
    )
    .unwrap();
    let initial = read_text(root.clone(), rel.clone(), Some(true)).unwrap();
    assert_eq!(initial["format"]["encoding"], "UTF-8");
    assert!(initial["revision"].is_string());
    let receipt = write_text(
        root.clone(),
        rel.clone(),
        "文章 🌊\n二".into(),
        Some(initial["revision"].as_str().unwrap().into()),
        None,
    )
    .unwrap();
    let path = d.path(&rel).display().to_string();
    assert_eq!(
        document_revision(path.clone()).unwrap().as_deref(),
        Some(receipt.revision.as_str())
    );
    assert_eq!(open_path(path.clone(), None).unwrap(), "文章 🌊\r\n二");
    let renamed = "新しい名前☕.md".to_owned();
    rename_file(
        root.clone(),
        rel.clone(),
        renamed.clone(),
        Some(receipt.revision.clone()),
    )
    .unwrap();
    assert!(save_path(
        path.clone(),
        "late".into(),
        Some(receipt.revision.clone()),
        None,
        None
    )
    .is_err());
    assert!(!d.path(&rel).exists());
    let target = d.path("copy.md");
    save_path(
        target.display().to_string(),
        "新しいコピー".into(),
        None,
        Some(path),
        None,
    )
    .unwrap();
    assert_eq!(fs::read_to_string(target).unwrap(), "新しいコピー");
    assert_eq!(
        fs::read_to_string(d.path(renamed.as_str())).unwrap(),
        "文章 🌊\r\n二"
    );
}
#[test]
fn target_read_only_failure_preserves_original() {
    let d = Fixture::new();
    let p = d.put("locked.md", "old");
    let snap = io::read(&p).unwrap();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let guard = fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(&p)
            .unwrap();
        assert!(io::save(&p, "replacement", Some(&snap.stamp.revision), None, None).is_err());
        assert_eq!(fs::read_to_string(&p).unwrap(), "old");
        drop(guard);
        assert_eq!(fs::read_dir(&d.0).unwrap().count(), 1);
    }
    io::save(&p, "unlocked", Some(&snap.stamp.revision), None, None).unwrap();
    assert_eq!(fs::read_to_string(p).unwrap(), "unlocked");
}
#[test]
fn utf8_exact_limit_and_one_byte_over() {
    let d = Fixture::new();
    let p = d.put("edge.md", "original");
    let rev = io::revision(&p).unwrap().unwrap();
    let mut bytes = "a".repeat(MAX_BYTES as usize - 1);
    let a = io::save(&p, &bytes, Some(&rev), None, None).unwrap();
    bytes.push('b');
    let b = io::save(&p, &bytes, Some(&a.revision), None, None).unwrap();
    assert_eq!(io::read(&p).unwrap().raw.len(), MAX_BYTES as usize);
    bytes.push('c');
    assert!(io::save(&p, &bytes, Some(&b.revision), None, None).is_err());
    assert_eq!(io::revision(&p).unwrap().unwrap(), b.revision);
}

#[test]
fn document_commands_registered_in_the_desktop_manifest() {
    let capability: serde_json::Value =
        serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
    let allowed = capability["permissions"].as_array().unwrap();
    let manifest = include_str!("../permissions/md-fs.toml");
    let handlers = include_str!("lib.rs")
        .split_once("tauri::generate_handler![")
        .unwrap()
        .1
        .split_once(']')
        .unwrap()
        .0;
    for command in handlers.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let id = format!("allow-{}", command.replace('_', "-"));
        assert!(
            allowed.iter().any(|v| v.as_str() == Some(id.as_str())),
            "missing {id}"
        );
        let declared = manifest.split("[[permission]]").any(|block| {
            block.contains(&format!("identifier = \"{id}\""))
                && block.contains(&format!("commands.allow = [\"{command}\"]"))
        });
        let generated = include_str!("../build.rs").contains(&format!("\"{command}\""));
        assert!(declared || generated, "missing registration for {command}");
    }
}
