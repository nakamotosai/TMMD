/* TMMD（透明MD） · 轻量本地 Markdown 阅读器（Tauri 2）
 * v1.3.0：导读地图视图（侧栏地铁图+进度）/ AI 章节导读卡（3判断+1反常识+1动作，LLM 生成+本机缓存）/ 设置面板 AI 网关配置
 * v1.2.1：窗口拖动修复——WebView2 不认 CSS -webkit-app-region，改 mousedown → startDragging()（capabilities 加 allow-start-dragging）
 * v1.2.0：正文本地图片/视频/音频渲染（asset 协议 convertFileSrc + 相对路径基于 md 目录解析）
 * v1.1.0：SVG 线性图标 / 工具栏分组+响应式溢出 / 历史与收藏合并 /
 *         主题降级防 dark palette 残留 / 路径规范化 / spawn 不覆盖已有 root
 */
/* global marked, hljs */
const $id = (s) => document.getElementById(s);
const $q = (s, r) => (r || document).querySelector(s);
const $qa = (s, r) => Array.from((r || document).querySelectorAll(s));

const __tauri = window.__TAURI__;
const invoke = (__tauri && __tauri.core.invoke) || null;
const listen = (__tauri && __tauri.event.listen) || null;
const wview = (__tauri && __tauri.webview && __tauri.webview.getCurrentWebview) ? __tauri.webview.getCurrentWebview() : null;

/* ---- 全局状态 ---- */
const LS = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  str(k, v) { try { localStorage.setItem(k, String(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
  raw(k) { try { return localStorage.getItem(k); } catch { return null; } },
};
// 编辑历史（自维护 undo/redo 栈；拦截 Ctrl+Z/Y 避免与 textarea 原生栈双倍回退）
const editHist = { undo: [], redo: [] };
/* 撤销栈上限:每步是整文快照,长文档不设限会越堆越大(2026-10-25 加) */
const UNDO_MAX = 200;
let prevEditValue = '';
let lastHistT = 0;
let histLock = false; // doUndo/doRedo 编程赋值期间抑制 input 记史
// resize 防抖计时器（重排工具栏溢出；曾用于透明窗合成层 hack，见 wire 内注释）
const resizeTimer = { _t: 0 };
const PALETTES = {
  dark: ['obsidian', 'charcoal', 'gruvbox'],
  light: ['neutral', 'paper'],
};
const SWATCH_COLORS = {
  'obsidian': '#121215', 'charcoal': '#2a2a2f', 'gruvbox': '#fe8019',
  'neutral': '#e4e4e7', 'paper': '#d9ccb2',
};
const GLASS_CONC_DEFAULT = 36;
const HALO_DEFAULT = 60;
const GLASS_TINT_DEFAULT = '#0a0a0c';
const ATMOS_PRESETS = {
  weak: { conc: 22, text: 100 },
  medium: { conc: GLASS_CONC_DEFAULT, text: 100 },
  strong: { conc: 65, text: 100 },
};
const atmosOf = (conc) => (Number(conc) >= 56 ? 'strong' : Number(conc) <= 26 ? 'weak' : 'medium');
const FONT_PRESETS = {
  read: { h1: 1.75, body: 16, code: 14 },
  code: { h1: 1.6, body: 15, code: 15 },
  demo: { h1: 2.1, body: 19, code: 16 },
};
function migrateGlass(g) {
  const d = { on: true, material: 'acrylic', tint: GLASS_TINT_DEFAULT, atmos: 'medium', halo: HALO_DEFAULT, ...ATMOS_PRESETS.medium };
  if (!(g && typeof g === 'object' && 'tint' in g)) return d;
  const out = { ...d };
  if (typeof g.on === 'boolean') out.on = g.on;
  out.material = (g.material === 'none' || g.material === 'acrylic' || g.material === 'mica') ? g.material : 'acrylic';
  if (typeof g.tint === 'string' && /^#[0-9a-fA-F]{6}$/.test(g.tint)) out.tint = g.tint;
  // 老存档没有 halo 键 → 落新默认(与 conc 不同:这个键没有"用户真调过"的历史包袱)
  out.halo = Math.min(100, Math.max(0, Number.isFinite(+g.halo) ? +g.halo : HALO_DEFAULT));
  const num = (v) => (Number.isFinite(+v) ? +v : NaN);
  // v1.8.1:老存档**就是旧默认档**时(12/25/35/30,说明用户从没动过浓度滑条),直接落新默认
  // (medium = 40);否则按正文区实际浓淡折算 —— 用户真调过的值不能被我覆盖。
  // 不这么分的话,旧默认档会折算成 43%,等于拿旧默认顶掉了用户新定的 40%(2026-10-25 实测踩到)。
  const LEGACY_MEDIUM = { base: 12, chrome: 25, reader: 35, pop: 30 };
  const isLegacyDefault = ['base', 'chrome', 'reader', 'pop'].every((k) => num(g[k]) === LEGACY_MEDIUM[k]);
  // v1.8:四路(base/chrome/reader/pop)→ 单一 conc。老存档按"正文区实际合成浓淡"折算:
  // 1-(1-base)(1-reader)(旧模型里 html+body 各画一次 base,此处按一次算,差值落在预设档内)。
  const eff = (Number.isFinite(num(g.base)) && Number.isFinite(num(g.reader)))
    ? 100 * (1 - (1 - num(g.base) / 100) * (1 - num(g.reader) / 100)) : NaN;
  const savedConc = Number.isFinite(num(g.conc)) ? num(g.conc)
    : (isLegacyDefault ? ATMOS_PRESETS.medium.conc : eff);
  if (Number.isFinite(savedConc)) out.conc = Math.round(Math.min(92, Math.max(5, savedConc)));
  const avg = (num(g.chrome) + num(g.reader) + num(g.pop)) / 3;
  out.atmos = Number.isFinite(out.conc)
    ? atmosOf(out.conc)
    : (Number.isFinite(avg) ? (avg >= 45 ? 'strong' : avg <= 18 ? 'weak' : 'medium') : 'medium');
  Object.assign(out, ATMOS_PRESETS[out.atmos]);
  // 用户存过自定义浓度时保留它(氛围档只负责回显高亮)
  if (Number.isFinite(savedConc)) out.conc = Math.round(Math.min(92, Math.max(5, savedConc)));
  return out;
}
// R12b 存档净化：tintDraft 是内存草稿，永不落盘（误点可取消的根基）
function persistGlass() {
  const g = (S.glass && typeof S.glass === 'object') ? { ...S.glass } : migrateGlass(null);
  delete g.tintDraft;
  return g;
}
// 旧字号三围精确命中用档名，否则正文>=18判演示、代码>=15判代码，余者阅读；三围数值原样保留
function migrateFontPreset() {
  const saved = LS.get('sr_font_preset', null);
  if (saved === 'read' || saved === 'code' || saved === 'demo') return saved;
  const h1 = +LS.get('sr_h1', 1.75), body = +LS.get('sr_body', 16), code = +LS.get('sr_code', 14);
  for (const k of ['read', 'code', 'demo']) {
    const p = FONT_PRESETS[k];
    if (h1 === p.h1 && body === p.body && code === p.code) return k;
  }
  return body >= 18 ? 'demo' : code >= 15 ? 'code' : 'read';
}

const S = {
  roots: LS.get('sr_roots', []),
  recent: LS.get('sr_recent', []),
  favorites: LS.get('sr_favorites', []),
  pageStyle: LS.get('sr_page_style', 'studio') === 'classic' ? 'classic' : 'studio',
  theme: LS.get('sr_theme', 'dark'),
  palette: LS.get('sr_palette', 'obsidian'),
  h1Size: LS.get('sr_h1', 1.75),
  bodySize: LS.get('sr_body', 16),
  codeSize: LS.get('sr_code', 14),
  fontPreset: migrateFontPreset(),
  glass: migrateGlass(LS.get('sr_glass', null)),
  sideW: LS.get('sr_side_w', 248),
  sideMode: LS.get('sr_side_mode', LS.get('sr_side_col', false) ? 'rail' : 'expanded'),
  sideCollapsed: LS.get('sr_side_col', false),
  sideCompact: LS.get('sr_side_compact', false),
  sideBottomH: LS.get('sr_side_bottom_h', 168),
  dockPinned: LS.get('sr_dock_pin', true) !== false,
  toolbarMode: LS.get('sr_tb_mode', 'icon'),
  bodyFont: LS.get('sr_body_font', 'sans'),
  measure: LS.get('sr_measure', 34),
  lineH: LS.get('sr_line_h', 1.7),
  codeLn: LS.get('sr_code_ln', true),
  /* 行内 code/引用的画法(设置 → 阅读增强)。默认 wash:不加盒子、不压亮度,又能一眼扫出代码片段。
   * 四档见 app.css 的 body.code-*;这里是 SSOT,LS 里存了非法值一律回落 wash。 */
  codeStyle: (() => { const v = LS.get('sr_code_style', 'wash'); return ['wash', 'underline', 'bare', 'plate'].includes(v) ? v : 'wash'; })(),
  focusMode: LS.get('sr_focus', false),
  zen: false,
  lang: LS.get('sr_lang', null),
  sysNoEffects: false,
  find: { q: '', hits: [], idx: -1, cs: false, re: false, ww: false },
  search: { q: '', hits: [], busy: false },
  root: null,
  cur: null,
  // R7 标签页：多 md 并存。tabs 存描述符（持久化只留路径三元组），raw/draft/editing 常驻内存。
  /* 启动要不要把上次那排标签原样摆回来。用户 2026-11-09:每次打开都是一堆旧文件,
   * 「每次都不是干净的重新打开」。默认 0 = 干净启动(空阅读区,历史仍留在左栏「最近打开」);
   * 1 = 旧行为(整排还原)。sr_tabs 两种模式都照常存,切回 1 立刻可用。 */
  restoreTabs: LS.get('sr_restore_tabs', null) === '1',
  // 干净启动时**根本不读**那份会话:读了再清会让启动瞬间打开的文件被误伤(S.tabs 已被替换)。
  tabs: (() => {
    if (LS.get('sr_restore_tabs', null) !== '1') return [];
    const t = LS.get('sr_tabs', []); return Array.isArray(t) ? t.filter((x) => x && typeof x.abs === 'string') : [];
  })(),
  activeKey: LS.get('sr_restore_tabs', null) === '1' ? LS.get('sr_active_tab', null) : null,
  view: 'tree',
  toc: [],
  editing: false,
  editDirty: false,
};

/* ==================== 渲染 ==================== */
/* v1.9.3:`headerIds` / `headerPrefix` 是 marked v13 之前的选项,当前 vendor 是 v15.0.12 —— 这两个
 * 早已无效(grep vendor 命中 0),标题 id 一直由我们的 buildToc 自己写。留着会给人"锚点前缀由
 * marked 管"的错觉,删掉。`breaks:true` 保留(产品既有口径:单换行出 <br>)。 */
marked.setOptions({ gfm: true, breaks: true });

// —— 本地多媒体（图片/视频/音频）asset 协议解析 ——
// WebView2 禁 file://；markdown 里的相对/绝对本地路径必须转成 tauri asset:// URL 才能加载。
let CURRENT_ABS = null; // 当前渲染 md 的绝对路径，marked.parse 同步执行期间有效

function isRemoteMedia(href) {
  return /^(https?:|data:|blob:|asset:)/i.test(href);
}

// URL href 路径解码：先剥离 ?query / #hash（保留 %23 / %3F），再做 UTF-8 百分号解码；
// 遇裸 '%'（如 100%/a.png）不抛错，按合法百分号片段逐段解码，且不把 '+' 转空格。
function decodeHrefPath(href) {
  const noQuery = String(href).trim().replace(/[?#][\s\S]*$/, '');
  try {
    return decodeURIComponent(noQuery);
  } catch {
    return noQuery.replace(/(?:%[0-9a-fA-F]{2})+/g, (m) => {
      try { return decodeURIComponent(m); } catch { return m; }
    });
  }
}

// 规整本地路径为 Windows 绝对路径（保留盘符/UNC，剥 \\?\ 前缀，折叠 ./.. 段）
function normLocalMediaPath(p) {
  let s = String(p).trim().replace(/^file:\/\//i, '');
  if (/^\\\\\?\\UNC\\/i.test(s)) s = '\\\\' + s.slice(8);
  else if (/^\\\\\?\\/i.test(s)) s = s.slice(4);
  const isUnc = /^\\\\/.test(s);
  const out = [];
  for (const seg of s.split(/[\\/]+/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return (isUnc ? '\\\\' : '') + out.join('\\');
}

// href → 可加载 src：远程/已转原样；本地先解码百分号再基于当前 md 目录解析成绝对路径转 asset
// （否则 CommonMark 的 %20 会被 convertFileSrc 二次编码成 %2520，Tauri 只解一次直接找不到文件）
function mediaSrc(href) {
  if (!href || isRemoteMedia(href)) return href;
  const tauri = window.__TAURI__ && window.__TAURI__.core;
  if (!tauri || !tauri.convertFileSrc) return href; // 非 Tauri 环境降级原样
  let raw = decodeHrefPath(href);
  if (/^file:\/\//i.test(raw)) raw = raw.replace(/^file:\/\//i, '');
  let abs;
  if (/^[a-zA-Z]:[\\/]/.test(raw) || /^\\\\/.test(raw) || raw.startsWith('/')) {
    abs = normLocalMediaPath(raw);
  } else if (CURRENT_ABS) {
    const m = CURRENT_ABS.match(/[\\/][^\\/]*$/);
    if (!m) return href; // 无目录上下文（如拖拽纯文件名）
    abs = normLocalMediaPath(CURRENT_ABS.slice(0, m.index) + '\\' + raw);
  } else {
    return href;
  }
  return tauri.convertFileSrc(abs);
}

marked.use({
  renderer: {
    image({ href, title, text }) {
      const src = mediaSrc(href);
      const q = (x) => String(x || '').replace(/"/g, '&quot;');
      return `<img src="${src}" alt="${q(text)}"${title ? ` title="${q(title)}"` : ''} loading="lazy">`;
    },
  },
});

// 渲染后补转 md 内 HTML 直插的多媒体（img/video/audio/source）——幂等，已转的 asset:// 原样
function fixMediaSrc(root) {
  $qa('img, video[src], audio[src], source[src]', root).forEach((el) => {
    const s = el.getAttribute('src');
    if (s) el.setAttribute('src', mediaSrc(s));
  });
}

// 本地图片加载失败（路径错/文件缺失）→ 降级显示文件名占位，不挂破图
function wireImgFallback(root) {
  $qa('img', root).forEach((img) => {
    img.addEventListener('error', () => {
      const f = (img.getAttribute('alt') || img.getAttribute('src') || 'image').replace(/^.*[\\/]/, '');
      img.classList.add('srh-img-err');
      img.alt = t('img.fail') + f;
      img.removeAttribute('src');
    }, { once: true });
  });
}

/* ---------------- 净化:v1.9.3 从「只删 script」换成白名单 + GFM tagfilter ----------------
 * 旧实现只 remove <script>、剥 on*、拦 javascript: —— <iframe srcdoc="<script>…</script>">、
 * <object>/<embed>/<meta http-equiv=refresh>、data:text/html 与 vbscript: 全部原样进 DOM
 * (2026-11-09 运行时实测:8 类危险标签存活)。这里按 GFM「tagfilter 是把 < 转义成文本」
 * 的语义处理,危险协议一律置空。 */
/** 这两个标签按 GFM tagfilter 转成**可见文本**(转义),不是直接删 —— 删掉等于改了作者内容 */
const TF_ESCAPE = new Set(['title', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext', 'style']);
/** 这些一律丢弃:可执行 / 可外联 / 可重定向 / 可提交 */
const TF_DROP = new Set(['script', 'object', 'embed', 'meta', 'link', 'base', 'frame', 'frameset', 'applet', 'param', 'portal']);
/** 这些只脱壳、保留子内容(丢掉会连作者的文字一起丢) */
const TF_UNWRAP = new Set(['form']);
const URL_ATTRS = new Set(['href', 'src', 'poster', 'action', 'formaction', 'cite', 'background', 'data', 'xlink:href']);
/** 只放行 http/https/mailto/asset/blob 与 data:image/*;相对路径原样(站内锚点也走这条) */
function safeUrl(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (/^(https?|mailto|asset|blob):/i.test(s)) return s;
    if (/^data:image\//i.test(s)) return s;
    return null;
  }
  return s;
}
function sanitize(root) {
  for (const el of [...root.querySelectorAll('*')]) {
    const tag = el.tagName.toLowerCase();
    if (TF_DROP.has(tag)) { el.remove(); continue; }
    if (TF_UNWRAP.has(tag)) { el.replaceWith(...el.childNodes); continue; }
    if (TF_ESCAPE.has(tag)) {
      const src = el.outerHTML;
      el.replaceWith(document.createTextNode(src));
    }
  }
  for (const n of [...root.querySelectorAll('*')]) {
    for (const a of Array.from(n.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') { n.removeAttribute(a.name); continue; }
      if (URL_ATTRS.has(name)) {
        const u = safeUrl(a.value);
        if (u === null) n.removeAttribute(a.name);
        else if (u !== a.value) n.setAttribute(a.name, u);
        continue;
      }
      if (name === 'srcset') {
        const items = String(a.value || '').split(',').map((x) => x.trim()).filter(Boolean);
        const ok = items.length > 0 && items.every((item) => safeUrl(item.split(/\s+/)[0]) !== null);
        if (!ok) n.removeAttribute(a.name);
      }
    }
  }
}
function highlightCode(root) {
  $qa('pre code', root).forEach((el) => {
    const lang = (el.className.match(/language-([\w+\-]+)/) || [])[1];
    try { el.innerHTML = hljs.highlight(el.textContent, { language: lang }).value; }
    catch { try { el.innerHTML = hljs.highlightAuto(el.textContent).value; } catch {} }
    el.classList.add('hljs');
  });
}
/* ---------------- 数学:v1.9.3 自己切分,不再靠 auto-render ----------------
 * 旧实现直接把整棵 DOM 交给 renderMathInElement,两个可复现的坏结果(2026-11-09 实测):
 *   1) `$$\nE=mc^2\n$$`(块级公式最常见的写法)不渲染 —— marked 的 breaks:true 在围栏内插了
 *      <br>,定界符跨不过去,结果是一段字面量 `$$ E=mc^2 $$`;
 *   2) `I paid $5 and $10 today.` 被当行内公式吃掉,正文变成 `I paid 5and5 and 5and10 today.`。
 * 现在改成:渲染前用正则把 `$$…$$`(可跨行)与 `$…$`(不跨行、内侧非空白、后面不紧跟数字)
 * 抠成占位元素,渲染后再对占位元素调用 katex —— 公式不进 marked 的段落解析,`<br>` 也就无从干扰。 */
/* 占位元素:块级用真 <div>(marked 认它是块起止、不会包进 <p>),行内用 <span>;统一用 .md-math-ph 找。 */
/** 标出「不许动」的区间:围栏代码块与行内代码(否则代码里的 $x$ 会被换成占位元素) */
function protectedRanges(s) {
  const mask = new Uint8Array(s.length);
  const mark = (a, b) => { for (let i = a; i < b; i++) mask[i] = 1; };
  const fenceRe = /^[ \t]*(`{3,}|~{3,})[^\n]*$/gm;
  let f = null, m;
  while ((m = fenceRe.exec(s))) {
    if (!f) f = { ch: m[1][0], len: m[1].length, start: m.index };
    else if (m[1][0] === f.ch && m[1].length >= f.len) { mark(f.start, m.index + m[0].length); f = null; }
  }
  if (f) mark(f.start, s.length);
  const codeRe = /(`+)[^`]*?\1/g;
  while ((m = codeRe.exec(s))) mark(m.index, m.index + m[0].length);
  return mask;
}
function preprocessMath(src) {
  const s = String(src == null ? '' : src);
  const mask = protectedRanges(s);
  const items = [];
  const out = [];
  let i = 0, last = 0;
  const esc = (k) => k > 0 && s[k - 1] === '\\';
  while (i < s.length) {
    if (mask[i] || s[i] !== '$' || esc(i)) { i++; continue; }
    if (s[i + 1] === '$' && !mask[i + 1]) {
      // 块级:跨行找不受保护的收尾 $$
      let j = i + 2;
      while (j < s.length && !(s[j] === '$' && s[j + 1] === '$' && !mask[j] && !mask[j + 1])) j++;
      if (j < s.length) {
        const tex = s.slice(i + 2, j);
        if (tex.trim()) {
          items.push({ tex: tex.trim(), display: true });
          out.push(s.slice(last, i), `\n\n<div class="md-math-ph" data-mi="${items.length - 1}"></div>\n\n`);
          last = j + 2; i = j + 2; continue;
        }
      }
      i += 2; continue;
    }
    // 行内:同一行内、内侧首尾非空白、收尾 $ 后面不紧跟数字(否则 $5 与 $10 会被吞)
    let j = i + 1;
    while (j < s.length && s[j] !== '\n' && s[j] !== '$' && !mask[j] && !esc(j)) j++;
    if (j < s.length && s[j] === '$' && !mask[j]) {
      const tex = s.slice(i + 1, j);
      const after = s[j + 1] || '';
      if (tex.trim() && !/^\s/.test(tex) && !/\s$/.test(tex) && !/\d/.test(after)) {
        items.push({ tex: tex.trim(), display: false });
        out.push(s.slice(last, i), `<span class="md-math-ph" data-mi="${items.length - 1}"></span>`);
        last = j + 1; i = j + 1; continue;
      }
    }
    i++;
  }
  out.push(s.slice(last));
  return { src: out.join(''), items };
}
function renderMath(root, items) {
  if (!window.katex || !items || !items.length) return;
  $qa('.md-math-ph', root).forEach((el) => {
    const it = items[Number(el.dataset.mi)];
    if (!it) return;
    const span = document.createElement(it.display ? 'div' : 'span');
    if (it.display) span.className = 'md-math-block';
    try {
      span.innerHTML = window.katex.renderToString(it.tex, { displayMode: it.display, throwOnError: false });
      const host = el.parentElement;
      // 兜底:占位如果被包进 <p>(且 p 里没有别的实质内容),把 p 整个换成公式块
      if (it.display && host && host.tagName === 'P' && !host.textContent.replace(/[\s​]/g, '')) host.replaceWith(span);
      else el.replaceWith(span);
    } catch { el.replaceWith(document.createTextNode(it.display ? '$$' + it.tex + '$$' : '$' + it.tex + '$')); }
  });
}
/* v1.9.3:标题 id 改成**确定性 slug**。
 * 旧实现 'srh-'+i+'-'+Math.random() 每次渲染都变 → 文内 [x](#target) 锚点、TOC 深链、
 * 导出物里的内链全部指向不存在的 id(2026-11-09 实测:同一 ## Same 连渲三次得三个不同 id,
 * targetExists:false)。同时把调用点提前到 renderMath 之前 —— KaTeX 会往标题里插 <span>,
 * 之后再取 textContent 会把渲染结果当标题文本。 */
const CJK_PUNCT = '\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2018\u2019\u201c\u201d\u2026\u2014\u2013\u00b7';
function slugifyHeading(text) {
  let s = String(text == null ? '' : text).toLowerCase();
  s = s.replace(/[\s\u3000]+/g, '-');
  s = s.replace(new RegExp('[' + CJK_PUNCT + ']', 'g'), '');
  s = s.replace(/[!-/:-@\[-`{-~]/g, '');
  s = s.replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  return s || 'section';
}
function buildToc(root) {
  const seen = new Map();
  return $qa('h1,h2,h3,h4,h5,h6', root).map((h) => {
    const text = h.textContent;
    if (!h.id) {
      const base = slugifyHeading(text);
      const n = seen.has(base) ? seen.get(base) + 1 : 0;
      seen.set(base, n);
      h.id = n ? `${base}-${n}` : base;
    } else {
      const cur = seen.get(h.id);
      seen.set(h.id, cur === undefined ? 0 : cur + 1);
    }
    return { level: +h.tagName[1], text, id: h.id };
  });
}
/** 站内锚点跳转:只滚阅读容器(不触发 WebView2 的 hash 导航,那会改写 location 并可能重载页面) */
function jumpToAnchor(id) {
  const rd = $id('readerInner');
  if (S.editing) {
    const h = S.toc.find(v => v.id === id);
    if (!h) return false;
    const ed = $id('editor');
    const pos = ed.value.indexOf(h.text);
    if (pos < 0) return false;
    if (editLayout === 'preview') setEditLayout('source');
    ed.focus(); ed.setSelectionRange(pos, pos + h.text.length); typewriterFollow(true);
    return true;
  }
  const el = rd.querySelector('#' + CSS.escape(id));
  if (!rd || !el) return false;
  const top = rd.scrollTop + (el.getBoundingClientRect().top - rd.getBoundingClientRect().top) - 12;
  rd.scrollTo({ top: Math.max(0, top), behavior: scrollBehavior() });
  el.classList.add('anchor-flash');
  setTimeout(() => el.classList.remove('anchor-flash'), 1200);
  return true;
}
/** 相对链接指向另一篇 md → 开成新标签页 */
function openRelativeDoc(href) {
  const cur = S.cur && S.cur.abs;
  if (!cur) return false;
  const clean = decodeHrefPath(href);
  if (!clean) return false;
  const dir = cur.replace(/[\\/][^\\/]*$/, '');
  const abs = normLocalMediaPath(dir + '\\' + clean);
  if (!abs) return false;
  openTab({ abs, name: abs.split(/[\\/]/).pop() });
  return true;
}
/* v1.9.3:阅读区链接委托 —— 旧版**完全没有**正文 <a> 的处理,WebView2 里点外链是就地导航,
 * 阅读器直接被换成那个网站(2026-11-09 运行时实测:挂捕获监听后 defaultPrevented:false,
 * 且该用例之后同页后续用例全部报 renderMarkdown is not defined)。 */
function wireReaderLinks() {
  const inner = $id('readerInner');
  if (!inner || inner.dataset.linksWired === '1') return;
  inner.dataset.linksWired = '1';
  inner.addEventListener('click', (e) => {
    if (e.button !== 0) return;
    const a = e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    const href = a.getAttribute('href') || '';
    e.preventDefault();   // 不论哪一种,都不许 WebView2 就地导航
    if (href.startsWith('#')) { jumpToAnchor(href.slice(1)); return; }
    if (/^(https?:|mailto:)/i.test(href)) {
      if (invoke) invoke('open_any', { path: href }).catch(() => {});
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;   // 其它协议一律吞掉
    if (/\.(md|markdown|mdx|txt)$/i.test(href.split('#')[0].split('?')[0])) { openRelativeDoc(href); return; }
    openRelativeDoc(href);
  });
}

/* v1.9:宽表进自己的横向槽(见 app.css .md-table-wrap)。marked 直接吐 <table>,
 * 这里只包一层 div,不改 DOM 语义;已有槽则跳过(重复渲染安全)。 */
function wrapTables(root) {
  for (const table of [...root.querySelectorAll('table')]) {
    if (!table.parentElement || table.parentElement.classList.contains('md-table-wrap')) continue;
    const w = document.createElement('div');
    w.className = 'md-table-wrap'; w.tabIndex = 0;
    w.setAttribute('role', 'region'); w.setAttribute('aria-label', t('w.table'));
    table.parentNode.insertBefore(w, table);
    w.appendChild(table);
  }
}

function createArticle(md, absParam) {
  const body = document.createElement('div');
  body.className = 'markdown-body';
  CURRENT_ABS = absParam || null;
  // v1.9.3:BOM 必须**无条件**先剥。旧正则 /^\uFEFF?---/ 只在文件带 frontmatter 时才吃 BOM,
  // 于是 "\uFEFF# Head" 渲染成 <p>\uFEFF# Head</p> —— 首标题直接不成立(2026-11-09 实测)。
  const src0 = String(md == null ? '' : md).replace(/^\uFEFF+/, '');
  const src1 = preprocessFootnotes(src0.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''));
  const math = preprocessMath(src1);
  try {
    body.innerHTML = marked.parse(math.src);
    sanitize(body);
    wrapTables(body);
    highlightCode(body);
    fixMediaSrc(body);
  } finally {
    CURRENT_ABS = null;
  }
  enhanceCodeBlocks(body);   // v1.7:代码块复制按钮 + 行号(必须在 highlightCode 之后)
  wireImgFallback(body);
  const toc = buildToc(body);
  renderMath(body, math.items);
  return { body, toc, src0 };
}
function renderMarkdown(md, absParam) {
  const inner = $id('readerInner');
  const { body, toc, src0 } = createArticle(md, absParam);
  S.toc = toc;
  if (isFindOpen() || S.find.hits.length) closeFind();
  inner.innerHTML = '';
  inner.appendChild(body);
  wireReaderLinks();
  const name = absParam ? absParam.split(/[\\/]/).pop() : '';
  document.title = name ? name + ' · TMMD' : t('app.title');
  const top = Math.max(0, Number(LS.raw('sr_scr_' + absParam)) || 0);
  const rd = inner;
  rd.scrollTop = top;
  const anchored = rd.scrollTop;
  const restore = () => {
    if (body.parentNode !== inner || S.editing) return;
    if (top > 0 && Math.abs(rd.scrollTop - anchored) < 1) rd.scrollTop = top;
    updateProgress(); syncReaderFade(); highlightCurrentToc();
  };
  requestAnimationFrame(restore);
  if (top > 0) {
    const waiting = [...body.querySelectorAll('img')].map(im => im.decode?.().catch(() => {}));
    Promise.allSettled([document.fonts.ready, ...waiting]).then(restore);
  }
  renderChapterRail();
  refreshFavDocBtn();
  renderDocBar();
  renderStatusBar(src0);
  if (S.view === 'toc' || S.view === 'map') renderSide();
}

// Anchor a block and its in-block offset, not an arbitrary pixel in a different layout.
// Binary search avoids walking the full document on every sidebar change.
function visibleParagraph() {
  const rd = $id('readerInner'), article = rd?.firstElementChild;
  if (!S.cur || S.editing || rd.hidden || rd.scrollTop < 2 || !article?.matches('.markdown-body')) return null;
  const top = rd.getBoundingClientRect().top + 24;
  const blocks = article.children;
  let lo = 0, hi = blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (blocks[mid].getBoundingClientRect().bottom < top) lo = mid + 1;
    else hi = mid;
  }
  const node = blocks[lo];
  if (!node) return null;
  const rect = node.getBoundingClientRect();
  return { node, dy: rect.top - top, height: rect.height, atEnd: rd.scrollHeight - rd.scrollTop - rd.clientHeight < 2 };
}
function restoreParagraph(anchor) {
  const rd = $id('readerInner');
  if (!anchor || S.editing || !rd.contains(anchor.node)) return;
  const { node, dy, height, atEnd } = anchor;
  const rect = node.getBoundingClientRect();
  const shift = dy < 0 && height > 0 ? dy * rect.height / height : dy;
  if (atEnd) rd.scrollTop = rd.scrollHeight;
  else rd.scrollTop += rect.top - rd.getBoundingClientRect().top - 24 - shift;
  updateProgress(); syncReaderFade();
}
function rememberScroll() {
  if (S.cur && S.cur.abs && !S.editing && !$id('readerInner').hidden) LS.str('sr_scr_' + S.cur.abs, $id('readerInner').scrollTop);
}

/* ==================== v1.9 阅读区边缘渐隐 ====================
 * 7 档非线性遮罩由这里生成(单层 gradient):只有"顶部/底部是否还有内容"翻转时才重写
 * mask-image,滚动过程不写样式。为什么不在 CSS 里用一条固定 16 档 gradient:
 * fade=0 时底部那组 stop 会全塌到 100%,整条 mask 从顶部的不透明一路渐变到 5%,
 * 正文会整页发虚(2026-10-29 在真实 WebView2 里实测踩到)。
 * 观察 inner 的尺寸而不是只监听 scroll:换字号、开关行号、切文档都可能让可滚高度变化。 */
const READER_FADE_PX = 28;
/* 7 档非线性 alpha:采样位置 15/30/45/60/75/87%,对应 5.1/14.9/30.2/50.2/70.2/85.1%。
 * 只在"顶/底是否还有内容"翻转时重建整条 mask,滚动过程不写样式。 */
const READER_FADE_STOPS = [
  ['#0000000d', .15], ['#00000026', .3], ['#0000004d', .45],
  ['#00000080', .6], ['#000000b3', .75], ['#000000d9', .87],
];
const readerFade = { mask: null };
function buildReaderMask(topOn, bottomOn) {
  if (!topOn && !bottomOn) return 'none';
  const px = READER_FADE_PX;
  const stops = [];
  if (topOn) {
    stops.push('transparent 0');
    for (const [c, f] of READER_FADE_STOPS) stops.push(c + ' ' + (px * f).toFixed(2) + 'px');
    stops.push('#000 ' + px + 'px');
  } else {
    stops.push('#000 0');
  }
  if (bottomOn) {
    stops.push('#000 calc(100% - ' + px + 'px)');
    for (const [c, f] of [...READER_FADE_STOPS].reverse()) stops.push(c + ' calc(100% - ' + (px * f).toFixed(2) + 'px)');
    stops.push('transparent 100%');
  } else {
    stops.push('#000 100%');
  }
  return 'linear-gradient(to bottom, ' + stops.join(', ') + ')';
}
function syncReaderFade() {
  const rd = $id('readerInner');
  if (!rd) return;
  const max = Math.max(0, rd.scrollHeight - rd.clientHeight);
  const topOn = max > 0 && rd.scrollTop > 1;
  const bottomOn = max > 0 && rd.scrollTop < max - 1;
  const mask = buildReaderMask(topOn, bottomOn);
  if (mask === readerFade.mask) return;
  rd.style.maskImage = mask;
  rd.style.webkitMaskImage = mask;
  readerFade.mask = mask;
}
function initReaderFade() {
  const rd = $id('readerInner');
  if (!rd) return;
  rd.addEventListener('scroll', syncReaderFade, { passive: true });
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => syncReaderFade());
    ro.observe(rd);
    ro.observe($id('reader'));
  }
  syncReaderFade();
}

/* ==================== 刷新 / 编辑 ==================== */
/* 离开编辑态前的守卫:2026-10-25 起走三选弹窗(保存 / 不保存 / 取消),
 * 不再是 window.confirm 的"只有放弃"。返回 true 表示可以继续。 */
let exiting = false;
let pendingFiles = 0;
const activeTab = () => S.cur && getTab(S.cur.abs);
const current = tab => !!tab && activeTab() === tab;
const versionOf = tab => tab?.draftVersion || 0;
const textOf = tab => current(tab) && S.editing ? $id('editor').value : (tab.draft ?? tab.raw);
const dirtyTab = tab => current(tab) ? S.editing && S.editDirty : !!tab.editDirty;
const normText = value => String(value ?? '').replace(/\r\n?/g, '\n');
function busy() { toast(t('w.busy')); return false; }
function changed() { toast(t('w.changed')); return false; }
async function readDocument(tab) {
  const data = tab.relPos && tab.rootPath
    ? await invoke('read_text', { root: tab.rootPath, rel: tab.relPos, snapshot: true })
    : await invoke('open_path', { path: tab.abs, snapshot: true });
  if (typeof data === 'string') return { raw: data, revision: null, format: null };
  if (!data || typeof data.raw !== 'string') throw Error('DOC_MISSING');
  return data;
}
function setSnapshot(tab, snap) {
  if (tab.revision !== snap.revision || tab.raw !== snap.raw) tab.hist = null;
  Object.assign(tab, { raw: snap.raw, format: snap.format, revision: snap.revision, stale: false });
  tab.readSeq = (tab.readSeq || 0) + 1;
}
function discardDraft(tab) {
  tab.draft = null; tab.editing = false; tab.editDirty = false; tab.hist = null; tab.caret = tab.editScroll = 0;
  if (current(tab)) { S.editDirty = false; leaveEdit(); }
}
async function confirmLeaveEdit() {
  const tab = activeTab(), before = versionOf(tab);
  if (tab?.saving || tab?.mutating) return busy();
  if (!S.editing || !S.editDirty) return true;
  const choice = await askUnsaved(null, tab);
  if (!current(tab) || before !== versionOf(tab)) return false;
  if (choice === 'save') return await saveEdit();
  if (choice !== 'discard') return false;
  discardDraft(tab);
  return true;
}
/* 编辑态按钮的文案:既要跟状态走,也要跟语言走 —— leaveEdit/enterEdit/语言切换共用一个出口 */
function syncEditBtn() {
  const applyTo = (b, compact) => {
    if (!b) return;
    const lab = b.querySelector('span'); const u = b.querySelector('use');
    if (S.editing) {
      if (lab) lab.textContent = compact ? t('unsaved.save') : t('edit.save');
      if (u) u.setAttribute('href', '#i-save');
      b.title = t('edit.saveTip');
      b.setAttribute('aria-label', t('edit.save')); b.classList.add('active');
    } else {
      if (lab) lab.textContent = compact ? t('menu.edit') : t('edit.edit');
      if (u) u.setAttribute('href', '#i-edit');
      b.title = t('edit.enterTip');
      b.setAttribute('aria-label', t('edit.edit')); b.classList.remove('active');
    }
  };
  applyTo($id('btnEdit'), false);
  applyTo($id('dockEdit'), true);
  applyTo($id('railEdit'), true);
  document.body.classList.toggle('writing', S.editing);
  syncWorkspace();
}
function leaveEdit() {
  if (!S.editing) return;
  clearTimeout(previewTimer);
  closeEditFind();
  S.editing = false;
  S.editDirty = false;
  const ed = $id('editor');
  if (ed) { ed.hidden = true; ed.value = ''; }
  const inner = $id('readerInner');
  if (inner) inner.hidden = false;
  const b = $id('btnEdit');
  if (b) syncEditBtn();
  syncHistBtns();
}
function enterEdit() {
  if (!S.cur) return toast(t('toast.noDoc'));
  if (exiting || S.editing || S.cur.mutating) return;
  if (isFindOpen()) closeFind();
  rememberScroll();
  const ed = $id('editor');
  if (!ed) return;
  ed.value = S.cur.draft ?? S.cur.raw ?? '';
  // 撤销栈按标签隔离:切回来时恢复该标签自己的历史(此前是全局单例,切标签即全丢)
  const tb = getTab(S.cur.abs);
  const h = (tb && tb.hist && Array.isArray(tb.hist.undo)) ? tb.hist : null;
  editHist.undo = h ? h.undo.slice() : [];
  editHist.redo = h ? h.redo.slice() : [];
  lastHistT = 0;
  prevEditValue = ed.value;
  const caret = Math.min(tb?.caret ?? 0, ed.value.length);
  ed.setSelectionRange(caret, caret);
  ed.hidden = false;
  $id('readerInner').hidden = true;
  S.editing = true;
  S.editDirty = S.cur.editDirty = ed.value !== normText(S.cur.raw);
  S.cur.editing = true;
  S.cur.draft = ed.value;
  setEditLayout(defaultEditLayout());
  const b = $id('btnEdit');
  if (b) syncEditBtn();
  syncHistBtns();
  ed.focus({ preventScroll: true });
  ed.scrollTop = tb?.editScroll || 0;
}
let lastHistType = '', lastHistCaret = -1;
function pushUndo(v, type = 'command') {
  const now = Date.now(), ed = $id('editor');
  const grouped = (type === 'insertText' || type.startsWith('deleteContent') || type === 'insertCompositionText') &&
    type === lastHistType && now - lastHistT < 500 &&
    (type === 'insertCompositionText' || lastHistCaret === ed.selectionStart - (type === 'deleteContentForward' ? 0 : ed.value.length - v.length));
  if (!grouped || !editHist.undo.length) editHist.undo.push(v);
  let total = 0;
  for (let i = editHist.undo.length - 1; i >= 0; i--) {
    total += editHist.undo[i].length;
    if (i < editHist.undo.length - 1 && (total > 8 * 1024 * 1024 || editHist.undo.length - i > UNDO_MAX)) {
      editHist.undo.splice(0, i + 1); break;
    }
  }
  lastHistT = now; lastHistType = type; lastHistCaret = ed.selectionStart;
  editHist.redo.length = 0;
  syncHistBtns();
}
/* 把当前撤销/重做栈存回活动标签(切走/保存/关标签前调用),配合 enterEdit 实现"按标签隔离"。 */
function stashHist() {
  const tb = getTab(S.activeKey);
  if (!tb) return;
  tb.hist = { undo: editHist.undo.slice(), redo: editHist.redo.slice() };
  tb.caret = $id('editor').selectionStart; tb.editScroll = $id('editor').scrollTop;
}
function syncHistBtns() {
  const u = $id('btnUndo'); if (u) u.disabled = !S.editing || !editHist.undo.length;
  const r = $id('btnRedo'); if (r) r.disabled = !S.editing || !editHist.redo.length;
  if ($id('sourceUndo')) $id('sourceUndo').disabled = u.disabled;
  if ($id('sourceRedo')) $id('sourceRedo').disabled = r.disabled;
}
/* v1.9.3:脏标唯一算法。旧版只有 doUndo/doRedo 会**重算**,input / Tab 缩进 / 查找替换
 * 一律 `= true` —— 于是把改动改回原文(或整段删掉再粘回去)后 tab 上的脏点仍然亮着,
 * 关窗时还要多弹一次三选。这里抽成一处,四个入口共用。 */
function recomputeDirty() {
  const ed = $id('editor');
  const raw = (S.cur && S.cur.raw != null) ? S.cur.raw : '';
  S.editDirty = !!ed && ed.value !== raw.replace(/\r\n?/g, '\n');
  const tab = activeTab();
  if (tab && S.editing) {
    tab.draft = ed.value; tab.editDirty = S.editDirty;
    tab.draftVersion = versionOf(tab) + 1;
    syncWorkspace();
    schedulePreview();
  }
}
function doUndo() {
  const ed = $id('editor');
  if (!S.editing || !editHist.undo.length || !ed) return;
  histLock = true;
  try {
    editHist.redo.push(ed.value);
    ed.value = editHist.undo.pop();
    prevEditValue = ed.value;
    lastHistT = 0;
    recomputeDirty();
  } finally { histLock = false; }
  syncHistBtns();
  renderTabs();
}
function doRedo() {
  const ed = $id('editor');
  if (!S.editing || !editHist.redo.length || !ed) return;
  histLock = true;
  try {
    editHist.undo.push(ed.value);
    ed.value = editHist.redo.pop();
    prevEditValue = ed.value;
    lastHistT = 0;
    recomputeDirty();
  } finally { histLock = false; }
  syncHistBtns();
  renderTabs();
}
// Writes are per-tab transactions. A receipt may acknowledge only the exact
// generation that was sent; typing during I/O never makes later work clean.
async function writeTabContent(tab, content, expected = tab.revision) {
  const args = { content, expected: expected ?? null, format: tab.format || null };
  const receipt = tab.relPos
    ? await invoke('write_text', { root: tab.rootPath, rel: tab.relPos, ...args })
    : await invoke('save_path', { path: tab.abs, ...args });
  tab.raw = content; tab.stale = false;
  tab.revision = receipt?.revision ?? null; tab.format = receipt?.format ?? tab.format;
  tab.readSeq = (tab.readSeq || 0) + 1;
}
function compareRows(panel, mine, other) {
  const a = normText(mine).split('\n'), b = normText(other).split('\n');
  let n = 0;
  while (n < Math.max(a.length, b.length) && a[n] === b[n]) n++;
  if (n === Math.max(a.length, b.length)) n = 0;
  for (const [lines, key] of [[a, 'w.mine'], [b, 'w.disk']]) {
    const section = document.createElement('section'), head = document.createElement('strong');
    head.textContent = t(key) + '  ·  ' + t('w.line', { n: n + 1 }); section.append(head);
    for (let i = n; i < Math.min(n + 4, Math.max(a.length, b.length)); i++) {
      const p = document.createElement('p'); p.textContent = lines[i]?.slice(0, 4096) ?? '—';
      if (a[i] !== b[i]) p.className = 'difference';
      section.append(p);
    }
    panel.append(section);
  }
}
async function resolveConflict(tab, content, gen) {
  tab.stale = true; syncWorkspace();
  let disk;
  try { disk = await readDocument(tab); }
  catch (e) {
    if (!String(e).includes('DOC_MISSING') || !current(tab)) throw e;
    const result = await openDialog({ title: t('w.missing'), sub: tab.abs, buttons: [
      { a: 'cancel', label: t('w.back') }, { a: 'locate', label: t('w.moved') },
      { a: 'copy', label: t('w.utf'), primary: true }] });
    // Leave the save transaction before launching another picker.
    if (result.action !== 'cancel') tab.recovery = result.action;
    return false;
  }
  if (gen !== versionOf(tab)) return changed();
  const r = await openDialog({ title: t('w.conflict'), sub: fileName(tab.abs) + '\n' + t('w.keepHint'),
    compare: [content, disk.raw], buttons: [
      { a: 'overwrite', label: t('conflict.overwrite') }, { a: 'cancel', label: t('w.back') },
      { a: 'both', label: t('w.keep'), primary: true }] });
  if (gen !== versionOf(tab) || r.action === 'cancel') return false;
  if (r.action === 'both') {
    const copy = await invoke('copy_draft', { path: tab.abs, content, format: tab.format || null });
    if (!copy?.path || normText(copy.snapshot?.raw) !== normText(content)) throw Error('COPY_VERIFY_FAILED');
    if (!getTab(copy.path)) S.tabs.push({ abs: copy.path, ...copy.snapshot, editing: false, editDirty: false });
    pushRecent(copy.path);
    toast(t('w.copyDone', { name: fileName(copy.path) }));
    if (gen !== versionOf(tab)) return false;
    setSnapshot(tab, disk);
    discardDraft(tab);
    if (current(tab)) renderMarkdown(tab.raw, tab.abs);
    tab.recheck = true;
    return 'copy';
  }
  if (r.action !== 'overwrite' || !disk.revision ||
      !(await askConfirm(t('conflict.overwrite'), t('w.confirm') + '\n' + tab.abs, t('conflict.overwrite')))) return false;
  if (gen !== versionOf(tab)) return changed();
  await writeTabContent(tab, content, disk.revision);
  return true;
}
/* 通用小弹窗:标题 + 可选说明 + 可选单行输入 + 按钮。返回 { action, value }。
 * action 取按钮的 data-a;输入值在 value。Escape / 点背景 = cancel。 */
function openDialog(opts) {
  return new Promise((resolve) => {
    const wrap = document.createElement('dialog');
    wrap.className = 'askwrap' + (opts.compare ? ' compare' : '');
    wrap.setAttribute('aria-label', opts.title || '');
    wrap.innerHTML = '<div class="askcard">'
      + '<div class="ask-title"></div><div class="ask-sub"></div>'
      + (opts.input != null ? '<input class="ask-input" type="text" spellcheck="false" />' : '')
      + '<div class="ask-btns"></div></div>';
    wrap.querySelector('.ask-title').textContent = opts.title || '';
    const sub = wrap.querySelector('.ask-sub');
    if (opts.sub) sub.textContent = opts.sub;
    else sub.remove();
    if (opts.compare) {
      const panel = document.createElement('div');
      panel.className = 'compare-grid';
      wrap.querySelector('.ask-btns').before(panel);
      compareRows(panel, ...opts.compare);
    }
    const inp = wrap.querySelector('.ask-input');
    let done;
    if (inp) {
      inp.value = opts.input || '';
      inp.addEventListener('keydown', (e) => {
        if (!e.isComposing && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(opts.primary || 'ok', inp.value); }
      });
    }
    const btns = wrap.querySelector('.ask-btns');
    (opts.buttons || []).forEach((b) => {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.dataset.a = b.a;
      if (b.primary) el.className = 'active';
      btns.appendChild(el);
    });
    done = (a, v) => {
      if (!wrap.isConnected) return;
      document.removeEventListener('keydown', onKey, true);
      wrap.close();
      wrap.remove();
      resolve({ action: a, value: v });
    };
    const onKey = (e) => {
      if (e.key === 'Escape' && !e.isComposing && wrap === [...document.querySelectorAll('dialog[open]')].pop()) {
        e.preventDefault(); e.stopImmediatePropagation(); done('cancel');
      }
    };
    wrap.addEventListener('cancel', (e) => { e.preventDefault(); done('cancel'); });
    document.addEventListener('keydown', onKey, true);
    wrap.addEventListener('click', (e) => {
      const a = e.target && e.target.dataset ? e.target.dataset.a : null;
      if (a) done(a, inp ? inp.value : undefined);
      else if (e.target === wrap) done('cancel');
    });
    document.body.appendChild(wrap); wrap.showModal();
    if (inp) { inp.focus(); inp.select(); }
    else (btns.querySelector('[data-a="cancel"]') || btns.querySelector('button'))?.focus();
  });
}
async function askUnsaved(mode, tab) {
  const names = (tab ? [tab] : S.tabs.filter(dirtyTab)).map(doc => fileName(doc.abs)).join(' · ');
  const r = await openDialog({
    title: t('unsaved.title'), sub: names + '\n' + t('unsaved.sub'),
    buttons: [{ label: t('unsaved.discard'), a: 'discard' }, { label: t('unsaved.cancel'), a: 'cancel' },
      { label: t('unsaved.save'), a: 'save', primary: true }],
  });
  return r.action;
}
/* 单行输入弹窗:返回去空白后的字符串,取消返回 null。 */
async function askText(title, value, sub) {
  const r = await openDialog({
    title, sub, input: value, primary: 'ok',
    buttons: [{ label: t('dlg.ok'), a: 'ok', primary: true }, { label: t('unsaved.cancel'), a: 'cancel' }],
  });
  if (r.action !== 'ok') return null;
  const v = String(r.value || '').trim();
  return v || null;
}
/* 两选确认弹窗。 */
async function askConfirm(title, sub, okLabel) {
  const r = await openDialog({
    title, sub, primary: 'ok',
    buttons: [{ label: okLabel, a: 'ok', primary: true }, { label: t('unsaved.cancel'), a: 'cancel' }],
  });
  return r.action === 'ok';
}
async function locateDocument(tab, gen) {
  if (!current(tab) || exiting || pendingFiles) return;
  pendingFiles++;
  try {
    const picked = await invoke('pick_file');
    if (!picked?.path || !current(tab) || gen !== versionOf(tab)) return;
    const path = picked.path, previous = tab.abs;
    if (getTab(path) || !tab.revision || await invoke('document_revision', { path }) !== tab.revision) return changed();
    if (!current(tab) || gen !== versionOf(tab) || previous !== tab.abs || getTab(path)) return changed();
    tab.abs = path; tab.relPos = null; tab.rootPath = null; tab.stale = false;
    S.activeKey = path; migratePath(previous, path); persistTabs();
    document.title = fileName(path) + ' · TMMD'; renderDocBar(); renderTabs(); schedulePreview();
  } catch (e) { toast(trErr(e)); }
  finally { pendingFiles--; }
}
async function saveTab(tab, compare = false) {
  if (!tab || getTab(tab.abs) !== tab) return false;
  if (tab.saving || tab.mutating) return busy();
  const gen = versionOf(tab), content = textOf(tab);
  if (typeof content !== 'string') return false;
  if (!dirtyTab(tab) && !compare && !tab.stale) return true;
  tab.saving = true; syncWorkspace();
  try {
    let result;
    try {
      if (compare) throw 'CONFLICT|';
      await writeTabContent(tab, content);
    } catch (e) {
      if (!String(e).includes('CONFLICT|')) throw e;
      result = await resolveConflict(tab, content, gen);
      if (!result) return false;
    }
    const exact = gen === versionOf(tab) && (result === 'copy' || content === textOf(tab));
    if (result !== 'copy') {
      tab.editDirty = !exact;
      if (current(tab)) {
        S.editDirty = !exact;
        stashHist();
        if (exact) lastHistT = 0;
      }
    }
    persistTabs(); renderTabs(); refreshTreeOrder();
    if (!exact) return changed();
    if (result !== 'copy' && !exiting) toast(t('toast.saved'));
    return true;
  } catch (e) {
    if (String(e).includes('CONFLICT|')) changed();
    else toast(t('toast.saveFail') + trErr(e));
    return false;
  } finally {
    tab.saving = false; syncWorkspace();
    if (tab.recheck) { tab.recheck = false; onFsChanged(tab.abs); }
    if (tab.recovery) {
      const next = tab.recovery; delete tab.recovery;
      setTimeout(() => {
        if (!exiting && current(tab) && gen === versionOf(tab)) {
          if (next === 'copy') saveAsDoc(); else locateDocument(tab, gen);
        }
      }, 0);
    }
  }
}
async function saveEdit() {
  if (!S.cur || !S.editing || exiting) return false;
  return saveTab(activeTab());
}
async function saveAllDirty() {
  for (const tab of S.tabs.slice()) {
    if (dirtyTab(tab) && !(await saveTab(tab))) return false;
  }
  return !anyDirty();
}
function anyDirty() { return S.tabs.some(dirtyTab); }
async function requestExit(installerPath = null) {
  if (exiting || pendingFiles || S.tabs.some(tab => tab.saving || tab.mutating) || document.querySelector('dialog[open]')) return busy();
  exiting = true;
  const initial = S.tabs.map(tab => [tab, versionOf(tab)]);
  let closing = false;
  try {
    const choice = anyDirty() ? await askUnsaved() : 'clean';
    if (choice === 'cancel') return false;
    if (choice === 'save' && !(await saveAllDirty())) return false;
    if (initial.some(([tab, gen]) => gen !== versionOf(tab)) || (choice !== 'discard' && anyDirty())) return changed();
    rememberScroll(); persistTabs();
    $id('editor').readOnly = true;
    if (installerPath) {
      setUpdateStatus(updStatus('upd.installing'));
      await invoke('update_install', { path: installerPath });
    }
    await invoke('allow_close');
    closing = true;
    return true;
  } finally {
    if (!closing) { exiting = false; $id('editor').readOnly = false; }
  }
}
async function refreshCurrent(auto = false) {
  auto = auto === true;
  const tab = activeTab();
  if (!tab || exiting) return false;
  if (tab.saving || tab.mutating) { tab.recheck = true; return auto ? false : busy(); }
  const seq = tab.readSeq = (tab.readSeq || 0) + 1;
  const gen = versionOf(tab), path = tab.abs, wasEditing = S.editing;
  const valid = () => current(tab) && seq === tab.readSeq && gen === versionOf(tab) && path === tab.abs &&
    !tab.saving && !tab.mutating && !exiting && wasEditing === S.editing;
  try {
    const disk = await readDocument(tab);
    if (!valid()) {
      if (auto && current(tab) && path === tab.abs && gen !== versionOf(tab) && seq === tab.readSeq) {
        tab.stale = disk.revision !== tab.revision || disk.raw !== tab.raw; syncWorkspace();
      }
      return false;
    }
    if (auto && (disk.revision ? disk.revision === tab.revision : disk.raw === tab.raw)) {
      tab.stale = false; syncWorkspace(); return true;
    }
    if (auto && wasEditing) { tab.stale = true; syncWorkspace(); toast(t('toast.fsEditing')); return false; }
    if (dirtyTab(tab)) {
      const choice = await askUnsaved(null, tab);
      if (choice === 'cancel' || !valid()) return false;
      if (choice === 'save') return saveEdit(); // the snapshot predates this save
    }
    if (!valid()) return false;
    rememberScroll(); discardDraft(tab); setSnapshot(tab, disk);
    renderMarkdown(tab.raw, tab.abs);
    persistTabs(); renderTabs();
    toast(t(auto ? 'toast.fsReloaded' : 'toast.refreshed'));
    return true;
  } catch (e) {
    if (valid()) { tab.stale = true; syncWorkspace(); toast(t('toast.refreshFail') + trErr(e)); }
    return false;
  }
}
/// 保存后按 mtime 重排文件树（最新在前）
async function refreshTreeOrder() {
  if (!S.root || !S.root.rootPath) return;
  const root = S.root, seq = root.treeSeq = (root.treeSeq || 0) + 1;
  try {
    const scan = await invoke('list_md_tree', { root: root.rootPath });
    if (S.root !== root || seq !== root.treeSeq) return;
    S.root.scan = scan;
    if (S.view === 'tree') renderSide();
  } catch (e) { if (root === S.root) toast(t('toast.readDirFail') + trErr(e)); }
}

/* ==================== 新建 / 另存为 / 重命名 / 删除(2026-10-25 编辑第二批) ====================
 * 全部走囚笼校验(Rust 侧 cage_join),前端只负责问清楚、刷新树、维护标签状态。 */
function withDefaultExtension(name) {
  return name && !fileName(name).includes('.') ? name + '.md' : name;
}
async function newDoc() {
  const root = S.root;
  if (!root?.rootPath || exiting) { toast(t('toast.needRoot')); return; }
  const rel = withDefaultExtension(await askText(t('dlg.newTitle'), t('new.defaultName'), t('w.name')));
  if (!rel || root !== S.root || exiting) return;
  try {
    await invoke('create_file', { root: root.rootPath, rel, content: '# ' + fileName(rel).replace(/\.[^.]+$/, '') + '\n\n' });
    await refreshTreeOrder();
    if (root === S.root && await openInRoot(rel) && !S.editing) enterEdit();
    toast(t('toast.created'));
  } catch (e) { toast(t('toast.createFail') + trErr(e)); }
}
async function saveAsDoc() {
  const tab = activeTab();
  if (!tab || exiting) return false;
  if (tab.saving || tab.mutating || pendingFiles) return busy();
  const content = textOf(tab), sourcePath = tab.abs, gen = versionOf(tab);
  pendingFiles++;
  let dest;
  try {
    const path = withDefaultExtension(await invoke('pick_save', { defaultName: fileName(sourcePath), directory: parentDirOf(sourcePath) }));
    if (!path) return false;
    if (!current(tab) || sourcePath !== tab.abs || gen !== versionOf(tab)) return changed();
    if (normPath(path) === normPath(sourcePath)) { toast(t('w.same')); return false; }
    dest = getTab(path);
    if (dest && (dirtyTab(dest) || dest.mutating || dest.saving || dest.editing)) {
      toast(t('w.destDirty')); dest = null; return false;
    }
    if (dest) dest.mutating = true;
    const expected = await invoke('document_revision', { path });
    if (expected && !(await askConfirm(t('w.copyReplace'), path, t('conflict.overwrite')))) return false;
    let format = tab.format;
    if (format && format.encoding !== 'UTF-8') {
      const choice = await openDialog({ title: t('w.encodeAsk'), sub: path, buttons: [
        { a: 'cancel', label: t('unsaved.cancel') }, { a: 'utf', label: 'UTF-8' },
        { a: 'original', label: t('w.encodingAs') + ' · ' + format.encoding, primary: true }] });
      if (choice.action === 'cancel') return false;
      if (choice.action === 'utf') format = { encoding: 'UTF-8', crlf: format.crlf };
    }
    if (sourcePath !== tab.abs || gen !== versionOf(tab) || dest !== getTab(path) || tab.saving || tab.mutating) return changed();
    const receipt = await invoke('save_path', { path, content, expected: expected ?? null, sourcePath, format });
    if (dest) setSnapshot(dest, { raw: content, ...receipt });
    pushRecent(path); refreshTreeOrder();
    toast(t('w.copyDone', { name: fileName(path) }));
    return true;
  } catch (e) {
    if (String(e).includes('CONFLICT|')) return changed();
    toast(t('toast.saveFail') + trErr(e)); return false;
  } finally { if (dest) dest.mutating = false; pendingFiles--; }
}
function migratePath(oldPath, newPath = null) {
  const same = p => normPath(p) === normPath(oldPath);
  for (const list of ['favorites', 'recent']) {
    const arr = S[list].flatMap(p => same(p) ? (newPath ? [newPath] : []) : [p]);
    S[list] = arr.filter((p, i) => arr.findIndex(v => normPath(v) === normPath(p)) === i);
    LS.set('sr_' + list, S[list]);
  }
  const y = LS.raw('sr_scr_' + oldPath);
  if (y && newPath) LS.str('sr_scr_' + newPath, y);
  LS.del('sr_scr_' + oldPath);
  renderRecent(); renderDocDrawer(); refreshFavDocBtn();
}
async function changeFile(target, remove) {
  const spec = target?.abs ? target : activeTab();
  if (!spec?.relPos || !spec.rootPath) { toast(t(remove ? 'toast.deleteOutOfRoot' : 'toast.renameOutOfRoot')); return false; }
  if (pendingFiles || exiting) return busy();
  const { abs, rootPath: root, relPos: rel } = spec;
  const tab = getTab(abs);
  if (tab?.saving || tab?.mutating) return busy();
  const gen = versionOf(tab);
  pendingFiles++;
  let locked = false;
  try {
    const expected = tab?.revision || await invoke('document_revision', { path: abs });
    let newRel, next;
    if (remove) {
      if (tab && dirtyTab(tab)) { toast(t('w.destDirty')); return false; }
      if (!(await askConfirm(t('dlg.deleteTitle'), t('dlg.deleteSub', { name: rel }) + '\n' + abs, t('menu.delete')))) return false;
    } else {
      newRel = withDefaultExtension(await askText(t('dlg.renameTitle'), rel, t('w.name')));
      if (!newRel || newRel === rel) return false;
      next = normLocalMediaPath(root + '\\' + newRel);
      if (!next || getTab(next)) { toast(t('err.exists')); return false; }
    }
    if (tab !== getTab(abs) || tab?.saving || tab?.mutating || versionOf(tab) !== gen) return changed();
    if (tab) {
      tab.mutating = true; locked = true;
      if (current(tab) && remove) $id('editor').readOnly = true;
    }
    if (remove) {
      await invoke('delete_file', { root, rel, expected });
      if (tab) await removeTab(tab);
    } else {
      await invoke('rename_file', { root, rel, newRel, expected });
      if (tab) {
        const here = current(tab);
        if (here) rememberScroll();
        tab.relPos = newRel; tab.abs = next; tab.readSeq = (tab.readSeq || 0) + 1;
        if (here) {
          S.activeKey = next; document.title = fileName(next) + ' · TMMD'; renderDocBar();
          if (!S.editing) renderMarkdown(tab.raw, next); else schedulePreview();
        }
      }
    }
    migratePath(abs, next);
    persistTabs(); renderTabs(); await refreshTreeOrder();
    toast(t(remove ? 'toast.deleted' : 'toast.renamed'));
    return true;
  } catch (e) {
    if (String(e).includes('CONFLICT|')) { if (tab) tab.stale = true; syncWorkspace(); return changed(); }
    toast(t(remove ? 'toast.deleteFail' : 'toast.renameFail') + trErr(e)); return false;
  } finally {
    if (locked) { tab.mutating = false; $id('editor').readOnly = false; }
    pendingFiles--;
  }
}
function renameDoc(target) { return changeFile(target, false); }
function deleteDoc(target) { return changeFile(target, true); }

/* ==================== 编辑态查找替换(2026-10-25 编辑第二批) ====================
 * 阅读态的 Ctrl+F 作用于渲染后的 DOM(能高亮);编辑态是 textarea,浏览器不允许高亮,
 * 所以这里做"选中 + 跳转 + 计数"的最小可用版:区分大小写的纯文本查找、替换当前、全部替换。
 * 每次改动都进撤销栈(Ctrl+Z 能退回来),并点亮标签脏点。 */
let editFind = { q: '', idx: 0 };
function buildEditFindBar() {
  const bar = document.createElement('div');
  bar.id = 'editFindBar';
  bar.className = 'findbar edit-find';
  bar.hidden = true;
  bar.innerHTML = '<input id="editFindQ" class="set-text" data-i18n-ph="edit.findPh" spellcheck="false">'
    + '<span id="editFindCnt" class="edit-find-cnt">0/0</span>'
    + '<button id="editFindPrev" class="icon-btn" data-i18n-title="edit.prev">\u2191</button>'
    + '<button id="editFindNext" class="icon-btn" data-i18n-title="edit.next">\u2193</button>'
    + '<input id="editFindR" class="set-text" data-i18n-ph="edit.replacePh" spellcheck="false">'
    + '<button id="editFindOne"><span data-i18n="edit.replaceOne"></span></button>'
    + '<button id="editFindAll"><span data-i18n="edit.replaceAll"></span></button>'
    + '<button id="editFindClose" class="icon-btn" data-i18n-title="win.close">\u2715</button>';
  document.body.appendChild(bar);
  const on = (id, ev, fn) => { const el = bar.querySelector('#' + id); if (el) el.addEventListener(ev, fn); };
  on('editFindQ', 'input', () => { editFind.idx = 0; editFindRun(0); });
  on('editFindNext', 'click', () => editFindRun(1));
  on('editFindPrev', 'click', () => editFindRun(-1));
  on('editFindOne', 'click', () => editFindReplaceOne());
  on('editFindAll', 'click', () => editFindReplaceAll());
  on('editFindClose', 'click', () => closeEditFind());
  on('editFindQ', 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editFindRun(e.shiftKey ? -1 : 1); } });
  on('editFindR', 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editFindReplaceOne(); } });
  applyI18n();
}
function closeEditFind() { const b = $id('editFindBar'); if (b) b.hidden = true; const ed = $id('editor'); if (ed) ed.focus(); }
function openEditFind() {
  if (!S.editing) return;
  if (editLayout === 'preview') setEditLayout('source');
  let b = $id('editFindBar');
  if (!b) { buildEditFindBar(); b = $id('editFindBar'); }
  b.hidden = false;
  const ed = $id('editor');
  const q = $id('editFindQ');
  if (!q) return;
  const sel = ed ? ed.value.slice(ed.selectionStart, ed.selectionEnd) : '';
  if (sel && !sel.includes('\n')) q.value = sel;   // 选中文本直接当查找词(编辑器惯例)
  q.focus();
  q.select();
  editFindRun(0);
}
/* dir=0 只重算计数;1/-1 跳下一个/上一个 */
function editFindRun(dir) {
  const ed = $id('editor');
  const q = $id('editFindQ');
  const cnt = $id('editFindCnt');
  if (!ed || !q) return;
  editFind.q = q.value;
  if (!editFind.q) { if (cnt) cnt.textContent = '0/0'; return; }
  const val = ed.value;
  const hits = [];
  let from = 0;
  for (;;) {
    const i = val.indexOf(editFind.q, from);
    if (i === -1) break;
    hits.push(i);
    from = i + editFind.q.length;
    if (hits.length > 5000) break;   // 兜底:极端情况不卡死
  }
  if (!hits.length) { if (cnt) cnt.textContent = '0/0'; return; }
  if (dir !== 0) {
    const cur = ed.selectionStart;
    let next;
    if (dir > 0) next = hits.find((h) => h > cur) ?? hits[0];
    else next = [...hits].reverse().find((h) => h < cur) ?? hits[hits.length - 1];
    editFind.idx = hits.indexOf(next);
    ed.focus();
    ed.setSelectionRange(next, next + editFind.q.length);
  }
  const at = hits[editFind.idx] != null ? editFind.idx : 0;
  if (cnt) cnt.textContent = (at + 1) + '/' + hits.length;
}
function editFindReplaceOne() {
  const ed = $id('editor');
  const r = $id('editFindR');
  if (!ed || !editFind.q) return;
  const cur = ed.value.slice(ed.selectionStart, ed.selectionEnd);
  if (cur !== editFind.q) { editFindRun(1); return; }   // 没选中命中项就先跳过去
  pushUndo(prevEditValue);
  ed.setRangeText(r ? r.value : '', ed.selectionStart, ed.selectionEnd, 'end');
  prevEditValue = ed.value;
  recomputeDirty();
  renderTabs();
  editFindRun(1);
}
function editFindReplaceAll() {
  const ed = $id('editor');
  const r = $id('editFindR');
  if (!ed || !editFind.q) return;
  const val = ed.value;
  if (!val.includes(editFind.q)) { editFindRun(0); return; }
  const n = val.split(editFind.q).length - 1;
  pushUndo(prevEditValue);
  ed.value = val.split(editFind.q).join(r ? r.value : '');
  prevEditValue = ed.value;
  recomputeDirty();
  renderTabs();
  toast(t('toast.replaced', { n }));
  editFindRun(0);
}

/* ==================== 打开文件(R7:统一进标签页) ==================== */
async function openExternal(abs) {
  return openTab({ abs, kind: 'ext' });
}
async function openInRoot(rel) {
  const root = S.root;
  if (!root || !root.scan || !root.rootPath) return toast(t('toast.needRoot'));
  const abs = root.rootPath.split('/').join('\\') + '\\' + rel.split('/').join('\\');
  return openTab({ abs, relPos: rel, rootPath: root.rootPath, kind: 'root' });
}

/* ==================== 标签页（R7：多 md 并存，浏览器式） ==================== */
// tab 描述符：{ abs, relPos?, rootPath?, raw?, draft?, editing?, editDirty? }；
// 持久化只留路径三元组（sr_tabs/sr_active_tab），内容重启重读，draft 不落盘。
// S.cur 恒指 active tab 的 live 文档，其余代码（保存/刷新/收藏/导读卡）零改动。
function persistTabs() {
  /* 干净启动模式下「一个标签都没有」不是一次真会话 —— 别拿空数组盖掉上次那份。
   * 否则用户在空窗里逛一下再开「还原」,能还原的只剩空:盘上必须留最近一次真实会话。 */
  if (!S.restoreTabs && S.tabs.length === 0) return;
  LS.set('sr_tabs', S.tabs.map((t) => ({ abs: t.abs, relPos: t.relPos || null, rootPath: t.rootPath || null })));
  LS.set('sr_active_tab', S.activeKey);
}
/* 路径比较统一走这里:后端(Tauri/notify)可能回反斜杠路径,而树/标签里是正斜杠拼的,
 * 直接 === 会静默不匹配(v1.7.0 的 watcher 就是这么死的)。只用于**比较**,不改存储值。 */
function normPath(p) { return String(p == null ? '' : p).replace(/\\/g, '/').toLowerCase(); }
function getTab(abs) { const k = normPath(abs); return S.tabs.find((t) => normPath(t.abs) === k); }
function stashTab() {
  rememberScroll();
  const t = getTab(S.activeKey);
  if (!t || !S.cur || normPath(S.cur.abs) !== normPath(t.abs)) return;
  t.raw = S.cur.raw;
  if (S.editing) { const ed = $id('editor'); t.draft = ed ? ed.value : null; t.editing = true; t.editDirty = S.editDirty; stashHist(); }
  else { t.draft = null; t.editing = false; t.editDirty = false; }
}
// R7：打开/切换串行化（连续双击/多文件拖拽/单实例连发/CDP 连发时渲染不交错）
let openChain = Promise.resolve();
function uiQueue(fn) { const p = openChain.then(fn); openChain = p.catch(() => {}); return p; }
function openTab(spec) { return uiQueue(() => openTabInner(spec)); }
function activateTab(t, opts) { return uiQueue(() => activateTabRaw(t, opts)); }
async function openTabInner(spec) {
  const abs = spec && spec.abs;
  if (!abs || exiting) return false;
  const existing = getTab(abs);
  const tab = existing || { abs, relPos: spec.relPos || null, rootPath: spec.rootPath || null, raw: null, draft: null, editing: false, editDirty: false };
  const ok = await activateTabRaw(tab, { recent: true, kind: spec.kind, add: !existing });
  if (!ok) return false;
  if (spec.relPos) { tab.relPos = spec.relPos; tab.rootPath = spec.rootPath || tab.rootPath; persistTabs(); refreshFavDocBtn(); }
  if (spec.kind === 'ext') await scanSiblingTree(abs);
  return true;
}
async function activateTabRaw(tab, opts = {}) {
  if (!tab || exiting || (!opts.add && !S.tabs.includes(tab))) return false;
  const old = activeTab();
  if (current(tab) && tab.raw !== null && tab.raw !== undefined) return true;
  if (tab.saving || tab.mutating || old?.saving || old?.mutating) return busy();
  const path = tab.abs, gen = versionOf(old), revision = tab.revision;
  let snap;
  try {
    // Prepare before asking to discard. An unreadable destination cannot destroy a draft.
    if (!tab.editDirty) snap = await readDocument(tab);
  } catch (e) {
    toast(t('toast.readFail') + trErr(e) + (trErrKey(e) === 'err.tooBig' ? t('toast.tooBigHint') : ''));
    return false;
  }
  const alive = () => !exiting && old === activeTab() && path === tab.abs && revision === tab.revision &&
    !tab.mutating && !tab.saving && (opts.add ? !getTab(path) : S.tabs.includes(tab));
  if (!alive() || gen !== versionOf(old)) return false;
  if (!(await confirmLeaveEdit()) || !alive()) return false;
  if (isFindOpen() || S.find.hits.length) closeFind();
  if (old) { stashTab(); leaveEdit(); }
  if (opts.add) S.tabs.push(tab);
  if (snap) {
    if (tab.raw !== snap.raw || tab.revision !== snap.revision) tab.draft = null;
    setSnapshot(tab, snap);
  }
  S.activeKey = tab.abs;
  S.cur = tab;
  renderMarkdown(tab.raw, tab.abs);
  if (tab.editing) enterEdit();
  if (opts.recent) pushRecent(tab.abs);
  markActive(tab.relPos || null);
  if (opts.kind) setView('toc');
  persistTabs(); renderTabs();
  return true;
}
async function removeTab(tab) {
  const idx = S.tabs.indexOf(tab);
  if (idx < 0) return false;
  const wasActive = current(tab);
  if (wasActive) { rememberScroll(); leaveEdit(); S.activeKey = null; S.cur = null; }
  S.tabs.splice(idx, 1);
  if (wasActive) {
    const next = S.tabs[Math.min(idx, S.tabs.length - 1)];
    if (!next || !(await activateTab(next, {}))) { if (!S.cur) renderEmpty(); }
  }
  persistTabs(); renderTabs();
  return true;
}
async function closeTab(abs) {
  const tab = getTab(abs);
  if (!tab || exiting) return false;
  if (tab.saving || tab.mutating) return busy();
  if (dirtyTab(tab)) {
    const gen = versionOf(tab);
    const choice = await askUnsaved(null, tab);
    if (choice === 'cancel' || gen !== versionOf(tab)) return false;
    if (choice === 'save' && !(await saveTab(tab))) return false;
  }
  return removeTab(tab);
}
function cycleTab(dir) {
  if (S.tabs.length < 2) return;
  const i = S.tabs.findIndex((t) => t.abs === S.activeKey);
  const n = S.tabs[(i + dir + S.tabs.length) % S.tabs.length];
  if (n) activateTab(n, {});
}
function parentDirOf(abs) {
  if (!abs) return '';
  const s = String(abs);
  const m = s.match(/^(.*)[\\/][^\\/]+$/);
  if (!m) return '';
  const d = m[1];
  return /^[a-zA-Z]:$/.test(d) ? d + '\\' : d;
}
async function revealInFolder(targetPath) {
  const p = targetPath || (S.cur && S.cur.abs) || (S.root && S.root.rootPath);
  if (!p) return toast(t('toast.noDoc'));
  if (!invoke) return toast(t('toast.needDesktop'));
  try {
    await invoke('reveal_in_folder', { path: p });
  } catch (e) {
    toast(t('toast.revealFail') + trErr(e));
  }
}
async function copyFilePath(targetPath) {
  const p = targetPath || (S.cur && S.cur.abs);
  if (!p) return toast(t('toast.noDoc'));
  try {
    await navigator.clipboard.writeText(p);
    toast(t('toast.pathCopied'));
  } catch {
    toast(t('toast.copyFail'));
  }
}
async function loadParentDirToSide(absPath) {
  const p = absPath || (S.cur && S.cur.abs);
  if (!p) return toast(t('toast.noDoc'));
  const dir = parentDirOf(p);
  if (!dir) return toast(t('toast.noFolder'));
  if (!invoke) return toast(t('toast.needDesktop'));
  const name = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || dir;
  const rootMeta = { id: 'r' + Date.now(), name, path: dir };
  if (!(await registerFolder(rootMeta))) return;
  if (S.sideCollapsed) applySideCollapsed(false);
  toast(t('toast.dirLoaded', { name }));
}
function countDocStats(raw) {
  const s = String(raw || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`~\[\]()!|]/g, ' ');
  const cjk = (s.match(/[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g) || []).length;
  const latin = (s.replace(/[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const words = cjk + latin;
  const mins = Math.max(1, Math.round(words / 360));
  return { words, mins };
}
function renderDocBar() {
  const strip = $id('docMetaStrip');
  const pill = $id('btnDocInfo');
  const pillDir = $id('docPillDir');
  const abs = S.cur && S.cur.abs;
  if (strip) strip.hidden = !abs;
  if (pill) pill.hidden = !abs;
  if (!abs) {
    if (pillDir) pillDir.textContent = '';
    const pop = $id('docInfoPop');
    if (pop && !pop.hidden) closeDrawers();
    return;
  }
  const dir = parentDirOf(abs);
  const segs = dir ? dir.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean) : [];
  const shortDir = segs.length >= 2 ? segs.slice(-2).join(' / ') : (segs[0] || dir || '');
  if (pillDir) pillDir.textContent = shortDir ? (shortDir + ' / ' + fileName(abs)) : fileName(abs);
  const nm = $id('dipName'); if (nm) nm.textContent = fileName(abs);
  const pt = $id('dipPath'); if (pt) pt.textContent = abs;
  const ld = $id('dipLoadDir');
  if (ld) {
    const sameRoot = S.root && dir && normPath(S.root.rootPath) === normPath(dir);
    ld.hidden = !!sameRoot;
  }
}
function renderStatusBar(rawOverride) {
  const st = $id('dipStats');
  const dms = $id('dmsStats');
  const abs = S.cur && S.cur.abs;
  if (abs) {
    const { words, mins } = countDocStats(rawOverride != null ? rawOverride : (S.cur && S.cur.raw));
    const txt = t('status.words', { n: words.toLocaleString() }) + ' · ' + t('status.readMin', { n: mins });
    if (st) st.textContent = txt;
    if (dms) dms.textContent = txt;
  } else {
    if (st) st.textContent = '';
    if (dms) dms.textContent = '';
  }
}
function renderLaunchpadRecent() {
  const box = $id('lpRecent');
  if (!box) return;
  const list = S.recent.slice(0, 5);
  box.hidden = !list.length;
  if (!list.length) { box.innerHTML = ''; return; }
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'lp-recent-head';
  head.textContent = t('doc.recent');
  box.appendChild(head);
  const wrap = document.createElement('div');
  wrap.className = 'lp-recent-list';
  list.forEach((abs) => {
    const row = document.createElement('div');
    row.className = 'lp-recent-row';
    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'lp-recent-main';
    main.title = abs;
    main.innerHTML = '<svg class="ic sm lp-recent-ic"><use href="#i-file"/></svg><span class="lp-recent-txt"><span class="lp-recent-name"></span><span class="lp-recent-path"></span></span>';
    main.querySelector('.lp-recent-name').textContent = fileName(abs);
    main.querySelector('.lp-recent-path').textContent = parentDirOf(abs) || abs;
    main.addEventListener('click', () => openExternal(abs));
    const rev = document.createElement('button');
    rev.type = 'button';
    rev.className = 'lp-recent-reveal';
    rev.title = t('file.revealFolder');
    rev.innerHTML = '<svg class="ic sm"><use href="#i-folder-open"/></svg><span></span>';
    rev.querySelector('span').textContent = t('docbar.folderShort');
    rev.addEventListener('click', (e) => { e.stopPropagation(); revealInFolder(abs); });
    row.appendChild(main);
    row.appendChild(rev);
    wrap.appendChild(row);
  });
  box.appendChild(wrap);
}
function renderEmpty() {
  S.cur = null;
  S.toc = [];
  leaveEdit();
  const inner = $id('readerInner');
  if (inner) {
    inner.hidden = false;
    const verTxt = ($id('settingsVer')?.textContent || '').replace(/^TMMD\s*/i, '') || 'v2.0';
    inner.innerHTML =
      '<div class="empty launchpad" id="readerEmpty">' +
        '<div class="lp-mark" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14M12 6v12"/><rect x="3" y="3" width="18" height="18" rx="4" opacity=".45"/></svg>' +
        '</div>' +
        '<div class="lp-brand-row"><h2>TMMD</h2><span class="lp-ver">' + verTxt + '</span></div>' +
        '<p class="lp-sub" data-i18n="empty.sub"></p>' +
        '<div class="empty-actions">' +
          '<button type="button" id="emptyOpenFolder" class="btn-primary"><svg class="ic sm"><use href="#i-folder"/></svg><span data-i18n="empty.openFolder"></span><kbd>Ctrl+Shift+O</kbd></button>' +
          '<button type="button" id="emptyOpenFile" class="btn-secondary"><svg class="ic sm"><use href="#i-file"/></svg><span data-i18n="empty.openFile"></span><kbd>Ctrl+O</kbd></button>' +
        '</div>' +
        '<div class="lp-recent" id="lpRecent" hidden></div>' +
        '<p class="empty-hint"><svg class="ic sm"><use href="#i-upload"/></svg><span data-i18n="empty.hint"></span></p>' +
      '</div>';
    $id('emptyOpenFolder')?.addEventListener('click', onOpenFolder);
    $id('emptyOpenFile')?.addEventListener('click', pickOpenFile);
  }
  document.title = t('app.title');
  markActive(null);
  refreshFavDocBtn();
  renderDocBar();
  renderStatusBar();
  renderLaunchpadRecent();
  try { applyI18n(); } catch { /* 空态重建后重贴语言 */ }
  if (S.view === 'toc' || S.view === 'map') renderSide();
}
function renderTabs() {
  const bar = $id('tabBar');
  if (!bar) return;
  bar.hidden = S.tabs.length === 0;
  bar.innerHTML = '';
  S.tabs.forEach((tb) => {   // 局部名不能叫 t:i18n 的 t() 会被遮蔽
    const b = document.createElement('div'); b.setAttribute('role', 'group');
    b.className = 'tab' + (tb.abs === S.activeKey ? ' active' : '');
    b.title = tb.abs;
    b.dataset.abs = tb.abs;
    const nm = document.createElement('button');
    nm.type = 'button'; nm.setAttribute('aria-pressed', String(tb.abs === S.activeKey));
    nm.className = 'tab-name';
    nm.textContent = fileName(tb.abs);
    b.insertAdjacentHTML('afterbegin', '<svg class="ic sm"><use href="#i-file"/></svg>');
    b.appendChild(nm);
    const dirty = (tb.abs === S.activeKey) ? (S.editing && S.editDirty) : !!tb.editDirty;
    const d = document.createElement('span');
    d.className = 'tab-dirty'; d.hidden = !dirty;
    d.textContent = '•'; d.setAttribute('aria-label', t('w.edit')); b.append(d);
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tab-x';
    x.title = t('tab.close');
    x.setAttribute('aria-label', t('tab.closeAria', { name: fileName(tb.abs) }));
    x.innerHTML = '<svg class="ic"><use href="#i-close"/></svg>';
    x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(tb.abs); });
    b.appendChild(x);
    b.addEventListener('click', () => { if (tb.abs !== S.activeKey) activateTab(tb, {}); });
    b.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, [
        { label: t('file.revealFolder'), fn: () => revealInFolder(tb.abs) },
        { label: t('file.copyPath'), fn: () => copyFilePath(tb.abs) },
        { label: t('file.loadParent'), fn: () => loadParentDirToSide(tb.abs) },
        { label: t('tab.close'), fn: () => closeTab(tb.abs) },
      ]);
    });
    bar.appendChild(b);
  });
  const act = bar.querySelector('.tab.active');
  if (act && act.scrollIntoView) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (typeof layoutToolbar === 'function') layoutToolbar();
  syncWorkspace(); syncWatch();
}
async function restoreTabs() {
  renderTabs();
  if (!S.tabs.length || !invoke) return;
  const target = getTab(S.activeKey) || S.tabs[0];
  for (const tab of [target, ...S.tabs.filter(v => v !== target)]) {
    if (await activateTab(tab, {})) return;
  }
  S.activeKey = null; S.cur = null; renderEmpty(); renderTabs();
}
function fileName(p) { return p.split(/[\\/]/).pop(); }
function pushRecent(abs) {
  S.recent = S.recent.filter((r) => r !== abs);
  S.recent.unshift(abs);
  if (S.recent.length > 40) S.recent.length = 40;
  LS.set('sr_recent', S.recent);
  renderRecent();
}

/// 打开文件后扫描所在目录，在文件树里显示同目录全部 .md（用后端 list_md_tree）
async function scanSiblingTree(abs) {
  if (!invoke) return;
  const dir = parentDirOf(abs), seq = ++rootSeq;
  try {
    const scan = await invoke('list_md_tree', { root: dir });
    if (seq !== rootSeq || !current(getTab(abs))) return;
    S.root = { scan, rootPath: dir, name: fileName(dir) || dir };
    if (S.view === 'tree') renderSide();
  } catch { /* 静默：目录无权或不存在，树保持现状 */ }
}

/* ==================== 收藏 ==================== */
function isFavorited(abs) { return S.favorites.includes(abs); }
function toggleFavorite(abs, btnEl) {
  if (isFavorited(abs)) {
    S.favorites = S.favorites.filter((f) => f !== abs);
    toast(t('toast.unfav'));
  } else {
    S.favorites = S.favorites.filter((f) => f !== abs);
    S.favorites.unshift(abs);
    if (S.favorites.length > 200) S.favorites.length = 200;
    toast(t('toast.fav'));
  }
  LS.set('sr_favorites', S.favorites);
  syncWorkspace(); if (S.view === 'tree') renderSide();
  if (btnEl) renderFavDocBtn(btnEl);
  else refreshFavDocBtn();
}
function renderFavDocBtn(btn) {
  if (!btn) return;
  const fav = S.cur ? isFavorited(S.cur.abs) : false;
  const lab = btn.querySelector('span');
  if (lab) lab.textContent = fav ? t('doc.favOn') : t('doc.fav');
  const u = btn.querySelector('use');
  if (u) u.setAttribute('href', fav ? '#i-star-fill' : '#i-star');
  btn.classList.toggle('active', fav);
  btn.title = fav ? t('doc.favTipOn') : t('doc.fav');
}
function refreshFavDocBtn() {
  const btn = $id('btnFavDoc');
  if (btn) { btn.disabled = !S.cur; renderFavDocBtn(btn); }
  const dFav = $id('dockFav');
  if (dFav) { dFav.disabled = !S.cur; renderFavDocBtn(dFav); }
  const dRev = $id('dockReveal'); if (dRev) dRev.disabled = !S.cur && !(S.root && S.root.rootPath);
  const dCp = $id('dockCopyPath'); if (dCp) dCp.disabled = !S.cur;
  const dEd = $id('dockEdit'); if (dEd) dEd.disabled = !S.cur;
  const rRev = $id('railReveal'); if (rRev) rRev.disabled = !S.cur && !(S.root && S.root.rootPath);
  const rEd = $id('railEdit'); if (rEd) rEd.disabled = !S.cur;
  const rf = $id('btnRefresh'); if (rf) rf.disabled = !S.cur;
  const ed = $id('btnEdit'); if (ed) ed.disabled = !S.cur;
  const rv = $id('btnMenuRevealFolder'); if (rv) rv.disabled = !S.cur;
  const cp = $id('btnMenuCopyPath'); if (cp) cp.disabled = !S.cur;
  const lp = $id('btnMenuLoadParent'); if (lp) lp.disabled = !S.cur;
  const inRoot = !!(S.cur && getTab(S.cur.abs) && getTab(S.cur.abs).relPos);
  const sa = $id('btnSaveAs'); if (sa) sa.disabled = !S.cur;
  const rn = $id('btnRenameDoc'); if (rn) rn.disabled = !inRoot;
  const dl = $id('btnDeleteDoc'); if (dl) dl.disabled = !inRoot;
  for (const id of ['btnExportHtml', 'btnExportPdf', 'btnPrint', 'setExportHtml', 'setPrintDoc']) {
    const btn = $id(id);
    if (btn) btn.disabled = !S.cur;
  }
}

/* ==================== 侧栏 ==================== */
function syncSideTabs() {
  $qa('#sideTabs .side-tab').forEach((b) => {
    const act = b.dataset.sideView === S.view;
    b.classList.toggle('active', act);
    b.setAttribute('aria-selected', act ? 'true' : 'false');
  });
  $qa('#shadowRail [data-rail-view]').forEach((b) => {
    b.classList.toggle('active', !S.sideCollapsed && b.dataset.railView === S.view);
  });
  $qa('#prismDock [data-dock-view]').forEach((b) => {
    b.classList.toggle('active', !S.sideCollapsed && b.dataset.dockView === S.view);
  });
}
function renderSide() {
  const side = $id('sideBody');
  side.innerHTML = '';
  $id('sideEmpty').hidden = true;
  const backBtn = $id('btnBackToTree');
  if (backBtn) backBtn.hidden = true;   // 顶置 4 格分段胶囊已取代旧返回按钮
  syncSideTabs();
  if (S.view === 'toc') { renderToc(side); return; }
  if (S.view === 'map') { renderMap(side); return; }
  if (S.view === 'search') { renderSearch(side); return; }
  renderTree(side);
}
function renderTree(side) {
  const favs = S.favorites.slice(0, 5);
  if (favs.length) {
    const head = document.createElement('h3'); head.className = 'library-fav-title'; head.textContent = t('w.faves');
    side.append(head);
    for (const path of favs) {
      const b = document.createElement('button'); b.className = 'library-fav'; b.title = path;
      b.innerHTML = '<svg class="ic sm"><use href="#i-star"/></svg><span></span>';
      b.lastElementChild.textContent = fileName(path);
      b.onclick = () => openExternal(path); side.append(b);
    }
  }
  if (S.rootsInvalid || S.offlineRoot || S.roots.length > 1) {
    const retry = document.createElement('div'); retry.className = 'library-retry';
    if (S.rootsInvalid) {
      const b = document.createElement('button'); b.textContent = t('w.retry'); b.title = t('w.roots');
      b.onclick = async () => { await loadLibraries(); renderSide(); }; retry.append(b);
    }
    for (const entry of S.roots) {
      if (entry.path === S.root?.rootPath && entry !== S.offlineRoot) continue;
      const b = document.createElement('button'); b.textContent = (entry === S.offlineRoot ? t('w.retry') + ' · ' : '') + entry.name;
      b.title = entry.path; b.onclick = () => loadRoot(entry); retry.append(b);
    }
    side.append(retry);
  }
  if (!S.root) { $id('sideEmpty').hidden = false; return; }
  const headRow = document.createElement('div');
  headRow.className = 'side-title-row';
  const titleEl = document.createElement('div');
  titleEl.className = 'side-title';
  titleEl.textContent = S.root.name || '…';
  titleEl.title = S.root.rootPath || '';
  const acts = document.createElement('div');
  acts.className = 'side-title-acts';
  const revBtn = document.createElement('button');
  revBtn.type = 'button';
  revBtn.className = 'side-mini-btn';
  revBtn.title = t('file.revealFolder');
  revBtn.innerHTML = '<svg class="ic sm"><use href="#i-folder-open"/></svg>';
  revBtn.addEventListener('click', () => revealInFolder(S.root.rootPath));
  const newBtn = document.createElement('button');
  newBtn.type = 'button';
  newBtn.className = 'side-mini-btn';
  newBtn.title = t('file.new');
  newBtn.innerHTML = '<svg class="ic sm"><use href="#i-plus"/></svg>';
  newBtn.addEventListener('click', () => newDoc());
  acts.appendChild(revBtn);
  acts.appendChild(newBtn);
  headRow.appendChild(titleEl);
  headRow.appendChild(acts);
  side.appendChild(headRow);
  if (S.root.scan?.skipped || S.root.scan?.truncated) {
    const note = document.createElement('div'); note.className = 'library-note';
    note.textContent = [S.root.scan.truncated && t('w.truncated'), S.root.scan.skipped && t('w.skipped', { n: S.root.scan.skipped })].filter(Boolean).join(' · ');
    side.append(note);
  }
  const tree = document.createElement('div');
  tree.className = 'tree';
  (S.root.scan && S.root.scan.tree ? S.root.scan.tree : []).forEach((n) => tree.appendChild(treeItem(n, 0)));
  side.appendChild(tree);
  if (S.cur) markActive(S.cur.relPos);
}
function treeItem(node, depth) {
  const wrap = document.createElement('div');
  wrap.className = 'tree-node';
  const isDir = node.type === 'dir';
  const it = document.createElement('button');
  it.className = 'tree-item ' + (isDir ? 'dir' : 'file');
  it.style.paddingLeft = (6 + depth * 17) + 'px';
  it.innerHTML = '<span class="caret"></span><svg class="ic sm"><use href="#i-' + (isDir ? 'folder-open' : 'file') + '"/></svg><span class="name"></span>';
  it.querySelector('.name').textContent = node.name;
  it.dataset.rel = node.path; it.dataset.kind = node.type;
  if (isDir) { it.querySelector('.caret').textContent = '▾'; it.setAttribute('aria-expanded', 'true'); }
  it.onclick = () => {
    if (isDir) {
      const box = wrap.querySelector(':scope > .tree-indent');
      if (box) { box.hidden = !box.hidden; it.setAttribute('aria-expanded', String(!box.hidden)); it.querySelector('.caret').textContent = box.hidden ? '▸' : '▾'; }
    } else openInRoot(node.path).then(ok => { if (ok && innerWidth < 880) applySideMode('rail'); });
  };
  wrap.appendChild(it);
  if (isDir && Array.isArray(node.children) && node.children.length) {
    const box = document.createElement('div');
    box.className = 'tree-indent';
    node.children.forEach((c) => box.appendChild(treeItem(c, depth + 1)));
    wrap.appendChild(box);
  }
  return wrap;
}
function markActive(rel) {
  $qa('#side .file').forEach((f) => f.classList.remove('active'));
  if (S.cur?.rootPath && normPath(S.cur.rootPath) !== normPath(S.root?.rootPath)) return;
  const el = $qa('#side .file').find(f => f.dataset.rel === rel);
  if (el) el.classList.add('active');
}
function renderToc(side) {
  if (!S.toc.length) { side.innerHTML = '<div class="side-empty">' + t('side.tocEmpty') + '</div>'; return; }
  const head = document.createElement('div');
  head.className = 'side-title'; head.textContent = t('side.tocTitle');
  side.appendChild(head);
  const list = document.createElement('div');
  list.className = 'tree';
  S.toc.forEach((h) => {
    const it = document.createElement('button');
    it.className = 'tree-item toc';
    it.style.paddingLeft = (10 + (h.level - 1) * 14) + 'px';
    it.dataset.tocId = h.id;
    it.dataset.level = h.level;
    it.textContent = h.text;
    it.onclick = () => { if (innerWidth < 880) applySideMode('rail'); jumpToAnchor(h.id); };
    list.appendChild(it);
  });
  side.appendChild(list);
}
const VIEW_BTNS = ['btnTree', 'btnToc', 'btnMap', 'btnFindLib'];
function setView(v) {
  S.view = v;
  VIEW_BTNS.forEach((id) => { const b = $id(id); if (b) b.classList.toggle('active', id === ({ tree: 'btnTree', toc: 'btnToc', map: 'btnMap', search: 'btnFindLib' }[v])); });
  renderSide();
}

/* ---- 大纲高亮：滚动时标记当前可见区域最顶的标题 ---- */
function highlightCurrentToc() {
  if (S.view === 'map') { updateMapHighlight(); return; }
  if (S.view !== 'toc' || !S.toc.length) return;
  const reader = $id('readerInner');
  const y = reader.getBoundingClientRect().top + 52;
  let cur = S.toc[0];
  for (const h of S.toc) {
    const el = document.getElementById(h.id);
    if (!el) continue;
    if (el.getBoundingClientRect().top <= y || reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 1) cur = h;
    else break;
  }
  $qa('#side .toc').forEach((it) => it.classList.remove('toc-active'));
  if (!cur) return;
  const act = $q('#side .toc[data-toc-id="' + CSS.escape(cur.id) + '"]');
  if (act) { act.classList.add('toc-active'); act.scrollIntoView({ block: 'nearest' }); }
}

/* ==================== 导读地图 + AI 章节卡（v1.3.0） ==================== */

/* 章节集合 = 深度 ≤2 的标题；无二级标题时降级用 h1 */
function chapterList() {
  const h2 = S.toc.filter((h) => h.level === 2);
  if (h2.length) return h2;
  return S.toc.filter((h) => h.level === 1);
}

/* 取某一章的正文纯文本（标题到下一个同级标题之间） */
function chapterText(idx) {
  const chs = chapterList();
  const h = chs[idx];
  if (!h) return '';
  const el = document.getElementById(h.id);
  if (!el) return '';
  let txt = h.text + '\n';
  for (let n = el.nextElementSibling; n; n = n.nextElementSibling) {
    if (/^H[1-3]$/.test(n.tagName) && +n.tagName[1] <= h.level) break;
    if (!/^(H4|H5|H6)$/.test(n.tagName)) txt += n.textContent + '\n';
    else txt += n.textContent + '\n';
  }
  return txt.slice(0, 6000);
}

/* ---- 导读地图视图 ---- */
function renderMap(side) {
  const chs = chapterList();
  if (!chs.length) { side.innerHTML = '<div class="map-empty">' + t('side.mapEmpty') + '</div>'; return; }
  const total = chs.length;
  // 每章字数（粗略）
  const lens = chs.map((c, i) => chapterText(i).length);
  const doneIdx = currentChapterIndex();
  const head = document.createElement('div');
  head.className = 'map-head';
  head.innerHTML =
    '<div class="map-title">' + t('view.map') + '</div>' +
    '<div class="map-prog"><div class="map-prog-fill" id="mapProgFill"></div></div>' +
    '<div class="map-prog-text" id="mapProgText"></div>';
  side.appendChild(head);
  const list = document.createElement('div');
  list.className = 'map-list';
  chs.forEach((h, i) => {
    const n = document.createElement('button');
    n.className = 'map-node';
    n.dataset.ch = String(i);
    n.innerHTML =
      '<div class="map-dot">' + (i + 1) + '</div>' +
      '<div class="map-meta"><div class="map-name"></div>' +
      '<div class="map-sub"><span>' + t('side.mapMin', { n: Math.max(1, Math.round(lens[i] / 400)) }) + '</span></div></div>';
    n.querySelector('.map-name').textContent = h.text;
    n.addEventListener('click', () => {
      if (innerWidth < 880) applySideMode('rail');
      jumpToAnchor(h.id);
    });
    list.appendChild(n);
  });
  side.appendChild(list);
  updateMapHighlight();
}

function currentChapterIndex() {
  const chs = chapterList();
  if (!chs.length) return -1;
  const reader = $id('readerInner');
  const y = reader.getBoundingClientRect().top + 52;
  let cur = 0;
  chs.forEach((h, i) => {
    const el = document.getElementById(h.id);
    if (el && (el.getBoundingClientRect().top <= y || reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 1)) cur = i;
  });
  return cur;
}
function updateMapHighlight() {
  if (S.view !== 'map') return;
  const cur = currentChapterIndex();
  $qa('#side .map-node').forEach((n) => {
    const i = +n.dataset.ch;
    n.classList.toggle('now', i === cur);
    n.classList.toggle('done', cur > i);
  });
  const chs = chapterList();
  const fill = $id('mapProgFill');
  const txt = $id('mapProgText');
  const pct = readerProgress();
  if (fill) fill.style.width = pct + '%';
  if (txt) txt.textContent = t('side.mapProgress', { i: cur + 1, n: chs.length, p: pct });
}
/* ==================== 下拉抽屉（文件/编辑/视图/文档/更多） ==================== */
let drawerOpen = null; // 当前打开的抽屉 id
function openDrawer(id, btn) {
  const d = $id(id);
  if (!d) return;
  if (drawerOpen === id) { closeDrawers(); return; }
  closeDrawers();
  const r = btn.getBoundingClientRect();
  d.hidden = false;
  const dw = d.offsetWidth || 240;
  const dh = d.offsetHeight || 200;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - dw - 8));
  let top = r.bottom + 6;
  if (top + dh > window.innerHeight - 10) {
    top = Math.max(8, r.top - dh - 8);
  }
  d.style.left = left + 'px';
  d.style.top = top + 'px';
  drawerOpen = id;
  btn.classList.add('active');
  if (id === 'menuDoc') renderDocDrawer();
}
function closeDrawers() {
  if (!drawerOpen) return;
  const el = $id(drawerOpen);
  if (el) el.hidden = true;
  $qa('[data-drawer].active, #btnDocInfo.active').forEach((x) => x.classList.remove('active'));
  drawerOpen = null;
}
function drawerFileRow(abs, isFav) {
  const row = document.createElement('div');
  row.className = 'drawer-item';
  row.dataset.abs = abs; // R12c(e)：右键菜单定位用
  const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = fileName(abs); nm.title = abs;
  const meta = document.createElement('span'); meta.className = 'meta';
  meta.textContent = abs.split(/[\\/]/).slice(-2, -1)[0] || '';
  const del = document.createElement('span'); del.className = 'del'; del.textContent = '✕';
  del.title = t('ctx.forget');
  del.onclick = (ev) => {
    ev.stopPropagation();
    if (isFav) { S.favorites = S.favorites.filter((f) => f !== abs); LS.set('sr_favorites', S.favorites); refreshFavDocBtn(); }
    else { S.recent = S.recent.filter((r) => r !== abs); LS.set('sr_recent', S.recent); }
    renderDocDrawer();
  };
  row.onclick = () => { closeDrawers(); openExternal(abs); };
  row.append(nm, meta, del);
  return row;
}
function renderDocDrawer() {
  const rec = $id('docRecent'); const fav = $id('docFavs');
  if (!rec || !fav) return;
  rec.innerHTML = ''; fav.innerHTML = '';
  if (!S.recent.length) rec.innerHTML = '<div class="drawer-empty">' + t('drawer.empty') + '</div>';
  else S.recent.slice(0, 8).forEach((a) => rec.appendChild(drawerFileRow(a, false)));
  const favs = S.favorites.slice(0, 8);
  if (!favs.length) fav.innerHTML = '<div class="drawer-empty">' + t('drawer.empty') + '</div>';
  else favs.forEach((a) => fav.appendChild(drawerFileRow(a, true)));
}
/* R12c(e)：右键菜单（单例 #ctxMenu；项复用 .menu-item 样式，onclick 自关+阻冒泡，不碰抽屉路由） */
function closeCtxMenu() { const m = $id('ctxMenu'); if (m) m.hidden = true; }
function showCtxMenu(x, y, items) {
  const m = $id('ctxMenu');
  if (!m || !items || !items.length) return;
  m.innerHTML = '';
  items.forEach((it) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item';
    b.disabled = !!it.disabled;
    const nm = document.createElement('span'); nm.textContent = it.label;
    b.appendChild(nm);
    b.onclick = (ev) => { ev.stopPropagation(); closeCtxMenu(); if (typeof it.fn === 'function') it.fn(); };
    m.appendChild(b);
  });
  m.hidden = false;
  m.style.left = Math.max(4, Math.min(x, window.innerWidth - m.offsetWidth - 8)) + 'px';
  m.style.top = Math.max(4, Math.min(y, window.innerHeight - m.offsetHeight - 8)) + 'px';
}
// 由绝对路径拼所在 root 的 rel（openInRoot 要 rel；拼法与 openInRoot 的 abs 互逆）
function relOfAbs(abs) {
  const rootPath = S.root && S.root.rootPath ? S.root.rootPath : null;
  if (!rootPath) return null;
  const rp = rootPath.split('/').join('\\').replace(/\\+$/, '');
  const ap = abs.split('/').join('\\');
  if (ap.toLowerCase().indexOf(rp.toLowerCase() + '\\') !== 0) return null;
  return ap.slice(rp.length + 1).split('\\').join('/');
}
function absOfRel(rel) {
  const rootPath = S.root && S.root.rootPath ? S.root.rootPath : null;
  if (!rootPath) return null;
  return rootPath.split('/').join('\\') + '\\' + String(rel).split('/').join('\\');
}

/* ==================== 工具栏双模式 + 溢出进 ⋮ 抽屉 ==================== */
/* 2026-10-25 用户实拍:窗口 1502px 很宽,工具栏却一直折叠着(主题/设置/玻璃缩在 ⋮ 里)。
 * 根因(实测复现):旧判据是"栏内各项宽 + 每项 5px ≤ #actions 的 clientWidth",而 #actions 是
 *   `flex: 0 1 auto; min-width: 148px` —— **宽度等于自己的内容宽**,拿它对内容求和是自指:
 *   ① 每项多算一个 5px(gap 只在项与项之间,N 项只有 N−1 个 gap)⇒ 落进 min-width 后恒为真;
 *   ② 折叠会让容器跟着变窄 ⇒ "放不下"永远成立 ⇒ **折进去就再也回不来**(用户看到的正是这个)。
 * 新判据:整条顶栏的**自然宽度** ≤ 顶栏可用宽度(全部可见项按真实尺寸 + gap 求和,减去顶栏 padding)。
 * 按钮折进抽屉后 offsetWidth = 0,自然宽走缓存 TB_W;切模式(图标↔文字)按钮宽会变 ⇒ 缓存作废并先全部归位再量。 */
let TB_W = new WeakMap();
function tbNatural(el) {
  const w = el.offsetWidth;
  if (w > 0) TB_W.set(el, w);                 // 只在可见时才能量到真尺寸
  return w > 0 ? w : (TB_W.get(el) || 34);    // 34 ≈ 图标模式按钮宽,仅当它从没在可见态被量过
}
function tbGap(el) { return parseFloat(getComputedStyle(el).columnGap) || 0; }
function tbBarWidth() {
  const bar = $id('actions'), moreBtn = $id('tbMore');
  if (!bar) return 0;
  let w = 0, n = 0;
  for (const c of bar.children) {
    if (c === moreBtn || c.hidden || getComputedStyle(c).display === 'none') continue;
    w += tbNatural(c); n++;
  }
  return n ? w + tbGap(bar) * (n - 1) : 0;
}
function tbFits(extra) {
  const bar = $id('actions'), moreBtn = $id('tbMore'), top = bar && bar.parentElement;
  if (!bar || !top) return true;
  let w = 0, n = 0;
  for (const c of top.children) {
    if (c === moreBtn || c.hidden || getComputedStyle(c).display === 'none') continue;
    // 非工具栏项用 max(offsetWidth, scrollWidth):标签栏被 flex 压窄后 offsetWidth 是压窄值,
    // 拿它求和会**低估**需求 ⇒ 折叠来得太晚,按钮会溢出压到品牌字上。
    w += (c === bar ? tbBarWidth() : Math.max(c.offsetWidth, c.scrollWidth || 0)); n++;
  }
  if (extra) { w += tbNatural(extra) + tbGap(bar); n++; }   // 归还一个:栏内多一个项、多一个 gap
  const topCS = getComputedStyle(top);
  const pad = (parseFloat(topCS.paddingLeft) || 0) + (parseFloat(topCS.paddingRight) || 0);
  const need = n ? w + tbGap(top) * (n - 1) : 0;
  return need <= top.clientWidth - pad - 2;                 // 2px 余量:防缩放/取整在边界抖动
}
function applyToolbarMode() {
  document.body.classList.toggle('tb-icon', S.toolbarMode === 'icon');
  document.body.classList.toggle('tb-text', S.toolbarMode === 'text');
  const bi = $id('setTbIcon'); if (bi) bi.classList.toggle('active', S.toolbarMode === 'icon');
  const bt = $id('setTbText'); if (bt) bt.classList.toggle('active', S.toolbarMode === 'text');
  // 按钮宽随模式变(图标 30 / 文字更宽):缓存作废,且**先全部归位**——折在抽屉里量不到真宽度
  TB_W = new WeakMap();
  const bar = $id('actions'), moreBtn = $id('tbMore'), box = $id('docMore');
  if (bar && moreBtn && box) while (box.firstElementChild) bar.insertBefore(box.firstElementChild, moreBtn);
  layoutToolbar();
}
function layoutToolbar() {
  const bar = $id('actions');
  const moreBtn = $id('tbMore');
  const box = $id('docMore');
  if (!bar || !moreBtn || !box) return;
  for (const c of bar.children) if (c !== moreBtn) tbNatural(c);   // 先把可见项量下来
  // 归还:空间足够时按序把溢出按钮移回 ⋮ 前
  let guard = 0;
  while (box.firstElementChild && tbFits(box.firstElementChild) && guard++ < 20) bar.insertBefore(box.firstElementChild, moreBtn);
  // 溢出:从右往左把放不下的按钮挪进 ⋮ 抽屉(prepend 保持原顺序)
  guard = 0;
  while (!tbFits(null) && guard++ < 20) {
    const els = Array.from(bar.children).filter((c) => c.dataset && c.dataset.overflow === '1');
    if (!els.length) break;
    box.prepend(els[els.length - 1]);
  }
  moreBtn.hidden = !box.children.length;
  if (drawerOpen === 'menuMore' && !box.children.length) closeDrawers();
}

/* ==================== 打字机模式(2026-10-25,v1.8 队列) ====================
 * 阅读侧的"其余淡出"已由专注模式覆盖;这里补**编辑侧**:打字时让光标所在行停在视口
 * 偏上位置(经典打字机滚动),省得写到屏幕底部才回滚一次。
 * 实现要点:textarea 无法只给某一行加样式,所以只做"滚动跟随 + 平滑";
 * 行高靠计算样式读,不写死(字号/行高都可调)。 */
function typewriterLineHeight(ed) {
  const cs = getComputedStyle(ed);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh) && lh > 0) return lh;
  const fs = parseFloat(cs.fontSize) || 14;
  return fs * 1.7;
}
function typewriterFollow(force = false) {
  if ((!S.editorTypewriter && !force) || !S.editing) return;
  const ed = $id('editor');
  if (!ed || !ed.clientWidth) return;
  cancelAnimationFrame(typewriterFollow.frame);
  typewriterFollow.frame = requestAnimationFrame(() => {
    if (!S.editing || !ed.clientWidth) return;
    const m = document.createElement('div');
    const style = getComputedStyle(ed);
    for (const key of ['font', 'lineHeight', 'letterSpacing', 'whiteSpace', 'overflowWrap', 'padding', 'tabSize', 'wordBreak', 'boxSizing']) m.style[key] = style[key];
    Object.assign(m.style, { position: 'fixed', visibility: 'hidden', pointerEvents: 'none', width: ed.clientWidth + 'px', top: '0', left: '0' });
    m.textContent = ed.value.slice(0, ed.selectionStart);
    const marker = document.createElement('span'); marker.textContent = '\u200b';
    m.append(marker); document.body.append(m);
    const y = marker.offsetTop + typewriterLineHeight(ed) / 2;
    m.remove();
    const top = Math.max(0, Math.min(ed.scrollHeight - ed.clientHeight, y - ed.clientHeight * .38));
    if (Math.abs(top - ed.scrollTop) > typewriterLineHeight(ed) / 2) ed.scrollTop = top;
  });
}
function applyTypewriter(on) {
  S.editorTypewriter = !!on;
  LS.set('sr_typewriter', S.editorTypewriter ? '1' : '0');
  document.body.classList.toggle('typewriter', S.editorTypewriter);
  const b = $id('setTypewriterOn');
  const b2 = $id('setTypewriterOff');
  b?.classList.toggle('active', S.editorTypewriter);
  b2?.classList.toggle('active', !S.editorTypewriter);
  if (S.editorTypewriter) typewriterFollow();
}

/* 启动是否还原来开的标签页。只影响**下次启动**该还原什么,不关掉当前已经开着的标签 ——
 * 用户此刻按这个开关,期望的是"下次干净",不是"现在就关我的文件"。 */
function applyRestoreTabs(on) {
  S.restoreTabs = !!on;
  LS.set('sr_restore_tabs', S.restoreTabs ? '1' : '0');
  $id('setRestoreOn')?.classList.toggle('active', S.restoreTabs);
  $id('setRestoreOff')?.classList.toggle('active', !S.restoreTabs);
}

/* ==================== 自研更新器(2026-10-25,用户定调:程序内部自己更新) ====================
 * 后端命令:update_check / update_download / update_install / update_note。
 * 这里只负责"问一句 + 显示进度 + 放行关窗";信任链(SHA-256、URL 前缀)全在后端。 */
let updLast = null;   // 最近一次的更新器状态(键+变量):切语言后要用新语言重画
let updKnown = null;  // 已知的更新清单(网络或缓存):设置行的状态文字点击时用它直接开弹窗
function updStatus(key, vars) { updLast = { key, vars }; return t(key, vars); }
function setUpdateStatus(s) {
  const el = $id('updState');
  if (el) el.textContent = s;
}
/* 已更新版本的常驻标记(顶栏设置键上一个小圆点)。
 * 2026-10-29(用户报「有新版本完全没有任何提示」):旧版唯一的信号是 2.6 秒就消失的气泡,
 * 而且后端的网络节流会把"有新版"这件事一起吞掉 —— 结果本地可以整天无声。
 * 现在:知道有新版本就挂标记,直到装掉 / 跳过 / 追平;抢焦点的那一次交给 promptUpdate()。*/
function setUpdateBadge(on, version) {
  const dot = $id('updDot');
  if (dot) { dot.hidden = !on; if (version) dot.dataset.v = version; }
  const el = $id('updState');
  if (el) el.classList.toggle('upd-known', !!on);
  if (!on) updKnown = null;   // 标记摘掉 = 本地不再认为有更新的版本
}
/* 自动检查发现新版:先挂标记(一定看得见),再按用户的意愿决定要不要弹窗打断。
 * update_prompt_gate 在后端只读地回答 ok / later / skip。
 * 命令失败时兜底 `ok`(宁可多弹一次也不能把新版藏起来),但要把错误说出来 ——
 * 2026-10-29 踩过:少登记一条 `allow-update-prompt-gate`(capabilities/default.json),
 * 调用被 ACL 拒掉,`catch` 静默吞成 ok,于是"稍后"当场失效;是 r12i 的 C1 把它揪出来的。*/
async function announceUpdate(m) {
  updKnown = m;
  setUpdateBadge(true, m.version);
  let gate = 'ok';
  if (invoke) {
    gate = await invoke('update_prompt_gate', { version: m.version }).catch((e) => {
      console.warn('[updater] update_prompt_gate failed, treating as "may prompt": ' + e);
      return 'ok';
    });
  }
  if (gate !== 'ok') return;
  await promptUpdate(m);
}
async function checkUpdate(force) {
  if (!invoke) return null;
  setUpdateStatus(updStatus('upd.checking'));
  try {
    const m = await invoke('update_check', { force: !!force });
    if (!m) { updKnown = null; setUpdateStatus(updStatus('upd.latest')); return null; }
    updKnown = m;
    setUpdateStatus(updStatus('upd.available', { v: m.version }));
    return m;
  } catch (e) {
    setUpdateStatus(updStatus('upd.failHdr', { e: trErr(e) }));
    return null;
  }
}
let updateInFlight = false;
async function runUpdate(m) {
  if (updateInFlight || exiting) return busy();
  updateInFlight = true;
  let off = null;
  setUpdateStatus(updStatus('upd.downloading', { p: 0 }));
  try {
    if (listen) {
      off = await listen('update-progress', (e) => {
        const p = (e && e.payload) || {};
        const pct = p.total ? Math.min(100, Math.round((p.received / p.total) * 100)) : 0;
        setUpdateStatus(updStatus('upd.downloading', { p: pct }));
      });
    }
  } catch { off = null; }
  try {
    const path = await invoke('update_download', { manifest: m });
    if (!(await requestExit(path))) { setUpdateStatus(''); return; }
    toast(t('upd.byebye'));
  } catch (e) {
    const msg = trErr(e);
    setUpdateStatus(updStatus('upd.failHdr', { e: msg }));
    toast(t('upd.fail') + msg);
  } finally {
    updateInFlight = false;
    if (off) { try { off(); } catch { /* ignore listener cleanup */ } }
  }
}
async function promptUpdate(m) {
  const mb = (Number(m.size || 0) / 1048576).toFixed(1);
  const r = await openDialog({
    title: t('upd.title', { v: m.version }),
    sub: t('upd.sub', { size: mb }) + (m.notes ? '\n\n' + m.notes : ''),
    primary: 'install',
    buttons: [
      { label: t('upd.install'), a: 'install', primary: true },
      { label: t('upd.later'), a: 'later' },
      { label: t('upd.skip'), a: 'skip' },
    ],
  });
  // 直接关掉 / 点空白 = 当作"稍后"(3 天内不再问)—— 旧版这里会把这次选择丢掉,下次启动再弹一遍
  const act = r.action === 'cancel' ? 'later' : r.action;
  if (act === 'later' || act === 'skip') {
    invoke('update_note', { version: m.version, action: act }).catch(() => {});
    setUpdateStatus(act === 'skip' ? updStatus('upd.latest') : updStatus('upd.available', { v: m.version }));
    setUpdateBadge(act !== 'skip', m.version);   // 跳过 = 连标记一起摘;稍后 = 留个痕迹
    if (act === 'skip') updKnown = null;
    return;
  }
  if (act === 'install') await runUpdate(m);
}
/* 启动后台检查:不抢流程,4 秒后静默问一次;有新版就挂标记并弹一次。
 * 2026-10-29(用户报「有新版本怎么完全没有任何提示,我是在设置面板里主动按了之后才知道」):
 * 旧版这里只 `toast()` 一下(2.6s 消失,窗口没在前台就基本等于没有),而后端在节流命中时
 * 连 `Some(manifest)` 都不会给 —— 两处叠起来就是"整天无声"。现在:标记常驻 + 弹窗一次,
 * 且后端只在节流时省网络请求、答案照给(见 update_check 注释)。*/
function scheduleUpdateCheck() {
  if (!invoke) return;
  setTimeout(async () => {
    const m = await checkUpdate(false);
    if (m) await announceUpdate(m);
    else setUpdateBadge(false);
  }, 4000);
}
/* 更新器:文案与状态自检(供 e2e 与肉眼核对,不改状态) */
function updateDebugInfo() {
  return { hasRow: !!$id('updState'), statusText: $id('updState') ? $id('updState').textContent : null };
}

/* 后端错误串是中文(命令层直接返回人话)。这里做一层**常见前缀**映射,让 EN/JA 界面不至于
 * 夹一整句中文;未命中的原样返回 —— 宁可露出中文,也不能把错误信息吞掉或改写成语义不同的句子。
 *
 * 约定(2026-10-25 复查后统一):**规则要么整句吃掉(`.*$`),要么只吃"中文那一段"**;
 * 绝不允许"吃一半留一半"——那会拼出 "Path is outside the registered folders:不在已登记库内"
 * 这种中英混句,比不翻译更难看。所以 `src-tauri/src/lib.rs` 里凡是被前缀规则命中的消息,
 * 其后半段只能是**数据**(路径 / OS 错误 / 数字),不能再留中文说明(说明都搬进下面的字典)。
 * r12f 的 E11 会把 lib.rs 里全部命令层中文错误串喂进来逐条验证,漏一条就红。 */
const ERR_MAP = [
  [/^DOC_MISSING$/, 'w.missing'], [/^SAME_PATH$/, 'w.same'],
  [/^ENCODING_LOSS$/, 'w.encoding'], [/^COPY_VERIFY_FAILED$/, 'w.checkFail'],
  [/^DUPLICATE_NAME$/, 'err.exists'], [/^ROOTS_INVALID$/, 'w.roots'],
  [/^(?:WRITE_BUSY|OPEN_BUSY)$/, 'w.busy'], [/^BAD_PRINT_PATH$/, 'err.badPath'],
  [/^CONFLICT\|.*$/, 'w.changed'],
  [/^路径非法.*$/, 'err.badPath'],
  [/^路径越界.*$/, 'err.outOfCage'],
  [/^应用句柄尚未初始化$/, 'err.noAppHandle'],
  [/^无法解析根目录: /, 'err.badRoot'],
  [/^无法解析路径$/, 'err.badPathResolve'],
  [/^无法解析路径: /, 'err.badPathResolve'],
  [/^无父目录$/, 'err.noParent'],
  [/^不是目录: /, 'err.notDir'],
  [/^目录不存在: /, 'err.noDir'],
  [/^不是文件/, 'err.notFile'],
  [/^仅支持 \.html \/ \.htm 文件$/, 'err.onlyHtml'],
  [/^仅支持.*文件$/, 'err.onlyExt'],
  [/^文件过大.*$/, 'err.tooBig'],
  [/^内容过大.*$/, 'err.tooBig'],
  [/^读文件失败: |^读取失败: |^无法读取文件: /, 'err.read'],
  [/^写临时文件失败/, 'err.writeTmp'],
  [/^替换文件失败/, 'err.replace'],
  [/^重命名失败: /, 'err.rename'],
  [/^源文件不存在: /, 'err.srcMissing'],
  [/^目标已存在: |^已存在同名文件: /, 'err.exists'],
  [/^创建目录失败: /, 'err.mkdir'],
  [/^移入回收站失败/, 'err.recycle'],
  [/^移入回收站被中断$/, 'err.recycleAbort'],
  [/^当前平台未实现回收站删除$/, 'err.recycleUnsupported'],
  // —— 导出 / 打开 / 浏览器 ——
  [/^导出 HTML 不存在/, 'err.exportHtmlMissing'],
  [/^导出失败: /, 'err.export'],
  [/^打开失败:路径为空$/, 'err.openEmpty'],
  [/^打开失败:不支持的协议$/, 'err.openProto'],
  [/^打开失败:路径不存在: ?/, 'err.openNotFound'],
  [/^打开失败: /, 'err.open'],
  [/^找不到 Chromium 内核浏览器.*$/, 'err.noBrowser'],
  [/^起无头浏览器失败: /, 'err.browserSpawn'],
  [/^PDF 未生成/, 'err.pdfFailed'],
  // —— 窗口 / 材质 ——
  [/^找不到主窗口$/, 'err.noWindow'],
  [/^关窗失败: /, 'err.closeFail'],
  [/^玻璃材质仅 Windows 支持$|^仅 Windows 支持$/, 'err.winOnly'],
  [/^未知探针: /, 'err.unknownProbe'],
  [/^读 backdrop 失败: /, 'err.backdropFail'],
  // —— 监听 / 材质 / 系统集成 ——
  [/^监听锁失败: |^创建监听失败: |^监听目录失败: /, 'err.watch'],
  [/^写安装脚本失败: /, 'err.installScript'],
  [/^起安装脚本失败: /, 'err.installSpawn'],
  [/^打开默认应用设置失败: /, 'err.openSettings'],
  [/^读默认打开方式失败: /, 'err.readAssoc'],
  [/^取 HWND 失败: /, 'err.noHwnd'],
  [/^材质记忆锁失败: /, 'err.glassLock'],
  [/^玻璃应用失败: /, 'err.glassApply'],
  // —— 更新链 ——
  [/^取更新清单失败: |^读更新清单失败: |^更新清单无效: /, 'err.manifest'],
  [/^更新清单里的 sha256 不合法$/, 'err.manifestSha'],
  [/^更新包来源不可信/, 'err.untrusted'],
  [/^更新包体积异常$/, 'err.badSize'],
  [/^更新包不存在: /, 'err.pkgMissing'],
  [/^建更新目录失败: /, 'err.updDir'],
  [/^下载失败: |^读下载流失败: |^建临时文件失败: /, 'err.download'],
  [/^写盘失败: /, 'err.write'],
  [/^落位失败: /, 'err.moveFail'],
  [/^校验失败/, 'err.sha'],
  [/^更新包名非法$/, 'err.pkgName'],
  [/^更新状态锁失败$/, 'err.updLock'],
  [/^更新包未经校验$|^没有已校验的更新包/, 'err.updUnverified'],
  [/^更新包位置非法$/, 'err.updBadDest'],
  [/^更新包校验失败: ?.*$/, 'err.pkgChanged'],
  [/^无法解析更新包路径: /, 'err.updBadDest'],
  [/^已校验的更新包已不存在,请重新下载$/, 'err.pkgMissing'],
  [/^读更新包失败: /, 'err.read'],
  [/^写文件失败|^保存失败/, 'err.write'],
  [/^删除失败/, 'err.delete'],
];
/* 细节层:命令层的错误串常带 Windows 的中文系统消息(拒绝访问 / 找不到文件 / 被占用),
 * EN/JA 界面里这几句也得翻,否则"前缀英文 + 后半句中文"更难看。未命中的原样露出 —— 不吞信息。 */
const ERR_TAIL_MAP = [
  [/拒绝访问/g, 'err.tailDenied'],
  [/系统找不到指定的文件。/g, 'err.tailNoFile'],
  [/系统找不到指定的路径。/g, 'err.tailNoPath'],
  [/另一个程序正在使用此文件/g, 'err.tailBusy'],
  [/文件名、目录名或卷标语法不正确。/g, 'err.tailBadName'],
  [/浏览器退出码/g, 'err.tailExitCode'],
  [/可改用「打印 \/ 存 PDF」手动另存/g, 'err.tailUsePrint'],
  [/期望\s*/g, 'err.tailExpected'],
  [/实际\s*/g, 'err.tailActual'],
];
function trErr(e) {
  let msg = String((e && e.message) || e || '');
  for (const [re, key] of ERR_MAP) {
    if (re.test(msg)) { msg = t(key) + msg.replace(re, ''); break; }
  }
  for (const [re, key] of ERR_TAIL_MAP) msg = msg.replace(re, t(key));
  return msg;
}
/** 命中的映射键(没命中返回 '')。用于"某一类错误要额外补一句可操作提示"的场景:
 * 提示文案本身也要走字典,否则 EN/JA 界面又会夹中文。 */
function trErrKey(e) {
  const msg = String((e && e.message) || e || '');
  for (const [re, key] of ERR_MAP) if (re.test(msg)) return key;
  return '';
}

/* ==================== 拖放(Tauri webview 事件拿磁盘路径) ==================== */
/* 可打开/可编辑的扩展名(前端唯一真源,必须与后端 DOC_EXTS + TEXT_EXTS 一致:
 * lib.rs 的 is_openable)。拖放、文件对话框、树过滤都走它,避免"树里有、点开报错"。 */
const DOC_EXT_RE = /\.(md|markdown|mdx|txt|html|htm)$/i;

function bindDragDrop() {
  if (wview && typeof wview.onDragDropEvent === 'function') {
    wview.onDragDropEvent((ev) => {
      const p = ev && ev.payload;
      if (!p) return;
      if (p.type === 'enter' || p.type === 'over') document.body.classList.add('dragover');
      else if (p.type === 'leave' || p.type === 'cancel') document.body.classList.remove('dragover');
      else if (p.type === 'drop') {
        document.body.classList.remove('dragover');
        const paths = (p.paths || []).filter((x) => DOC_EXT_RE.test(x));
        (async () => { for (const ph of paths) await openExternal(ph); })();   // R7：多文件依次进标签页
      }
    });
    return;
  }
  let depth2 = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); depth2++; document.body.classList.add('dragover'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => { if (--depth2 <= 0) { depth2 = 0; document.body.classList.remove('dragover'); } });
  window.addEventListener('drop', (e) => {
    e.preventDefault(); depth2 = 0; document.body.classList.remove('dragover');
    // A browser File has no durable path: never replace an active tab's DOM.
    if (!S.cur && !invoke) {
      const f = Array.from(e.dataTransfer.files || []).find(file => DOC_EXT_RE.test(file.name));
      if (f && f.size <= 8 * 1024 * 1024) f.text().then(md => { if (!S.cur) renderMarkdown(md, f.name); });
    } else toast(t('toast.needDesktop'));
  });
}

/* ==================== 自绘窗口控件 ==================== */
const winApi = (__tauri && __tauri.window && typeof __tauri.window.getCurrentWindow === 'function') ? __tauri.window.getCurrentWindow() : null;
function bindWinCtrl() {
  if (!winApi) return;
  $id('btnMin')?.addEventListener('click', () => winApi.minimize().catch(() => {}));
  $id('btnMax')?.addEventListener('click', async () => { try { const old = await winApi.isMaximized(); if (old) { await winApi.unmaximize(); $id('btnMax').textContent = '▢'; } else { await winApi.maximize(); $id('btnMax').textContent = '⤧'; } } catch {} });
  $id('btnClose')?.addEventListener('click', () => winApi.close().catch(() => {}));
}

/* ==================== 侧栏折叠/调宽 ==================== */
function applySideWidth(w) {
  document.documentElement.style.setProperty('--side-w', w + 'px');
  S.sideW = w;
  LS.set('sr_side_w', w);
  // 侧栏宽度只走拖拽分隔条（#sideResizer），面板内滑杆已删，不再回写控件
}
// 三态全悬浮侧栏状态机（expanded 展开浮岛 → rail 悬浮迷你图标岛 → hidden 彻底隐藏）
function toggleSide() {
  if (window.innerWidth < 880) sideManualLock = true;
  sideAutoFolded = false;
  const next = S.sideMode === 'expanded' ? 'rail' : (S.sideMode === 'rail' ? 'hidden' : 'expanded');
  applySideMode(next);
}
function applySideMode(mode) {
  const anchor = mode !== S.sideMode ? visibleParagraph() : null;
  const m = (mode === 'expanded' || mode === 'rail' || mode === 'hidden') ? mode : 'expanded';
  S.sideMode = m;
  S.sideCollapsed = m !== 'expanded';
  LS.set('sr_side_mode', m);
  LS.set('sr_side_col', S.sideCollapsed);
  document.body.dataset.sideMode = m;
  document.body.classList.toggle('side-collapsed', S.sideCollapsed);
  const side = $id('side');
  if (side) { side.classList.toggle('collapsed', S.sideCollapsed); side.inert = m !== 'expanded' || S.zen; }
  if ($id('shadowRail')) $id('shadowRail').inert = m !== 'rail' || S.zen;
  if ($id('reader')) $id('reader').inert = !S.zen && innerWidth < 880 && m === 'expanded';
  $id('navScrim').hidden = S.zen || m !== 'expanded' || innerWidth >= 880;
  const btn = $id('btnSideToggle');
  if (btn) {
    const lab = btn.querySelector('span'); if (lab) lab.textContent = S.sideCollapsed ? t('side.show') : t('view.hideSide');
    const u = btn.querySelector('use'); if (u) u.setAttribute('href', S.sideCollapsed ? '#i-side-off' : '#i-side');
    btn.title = S.sideCollapsed ? t('side.show') : t('view.hideSide');
  }
  const sb = $id('btnSide');
  if (sb) {
    const previous = document.activeElement;
    if (previous?.closest('[inert]')) sb.focus({ preventScroll: true });
    sb.setAttribute('aria-expanded', String(m === 'expanded'));
  }
  if (sb) {
    sb.classList.toggle('active', m === 'expanded');
    const u = sb.querySelector('use');
    if (u) u.setAttribute('href', m === 'hidden' ? '#i-side-off' : '#i-side');
    sb.title = m === 'expanded' ? t('side.foldToMini') : (m === 'rail' ? t('side.hideCompletely') : t('side.expand'));
  }
  syncSideTabs(); restoreParagraph(anchor);
}
function applySideCollapsed(c) {
  applySideMode(c ? (S.sideMode === 'hidden' ? 'hidden' : 'rail') : 'expanded');
}
function applyDockPin(pinned) {
  S.dockPinned = !!pinned;
  LS.set('sr_dock_pin', S.dockPinned);
  document.body.classList.toggle('dock-autohide', !S.dockPinned);
  const dp = $id('dockPin');
  if (dp) {
    dp.classList.toggle('active', S.dockPinned);
    const u = dp.querySelector('use');
    if (u) u.setAttribute('href', S.dockPinned ? '#i-pin' : '#i-pin-off');
  }
  $id('setDockPinOn')?.classList.toggle('active', S.dockPinned);
  $id('setDockPinOff')?.classList.toggle('active', !S.dockPinned);
}
/* ==================== 侧栏下半（R8a：最近十条＋中间可拖） ==================== */
function applySideBottomH(h) {
  h = Math.max(48, Math.min(600, Math.round(Number(h) || 180)));
  document.documentElement.style.setProperty('--side-bottom-h', h + 'px');
  S.sideBottomH = h;
  LS.set('sr_side_bottom_h', h);
}
function renderRecent() {
  const box = $id('recentList');
  if (!box) return;
  box.innerHTML = '';
  const cnt = $id('recentCount');
  const list = S.recent.slice(0, 10);
  if (cnt) cnt.textContent = list.length ? t('side.countItems', { n: list.length }) : '';
  if (!list.length) {
    box.innerHTML = '<div class="side-empty">' + t('side.recentEmpty') + '</div>';
    if (!S.cur) renderLaunchpadRecent();
    return;
  }
  list.forEach((abs) => {
    const wrap = document.createElement('div');
    wrap.className = 'side-recent-wrap';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'side-recent';
    b.title = abs;
    b.dataset.abs = abs;
    const nm = document.createElement('span');
    nm.className = 'tab-name';
    nm.textContent = fileName(abs);
    const dir = document.createElement('span');
    dir.className = 'recent-dir';
    dir.textContent = parentDirOf(abs) || abs;
    b.appendChild(nm);
    b.appendChild(dir);
    b.addEventListener('click', () => openExternal(abs));
    const rev = document.createElement('button');
    rev.type = 'button';
    rev.className = 'side-recent-reveal';
    rev.title = t('file.revealFolder');
    rev.innerHTML = '<svg class="ic sm"><use href="#i-folder-open"/></svg>';
    rev.addEventListener('click', (e) => { e.stopPropagation(); revealInFolder(abs); });
    wrap.appendChild(b);
    wrap.appendChild(rev);
    box.appendChild(wrap);
  });
  if (!S.cur) renderLaunchpadRecent();
}
let vResizeDragging = false;
function bindSideVResizer() {
  const rz = $id('sideVResizer');
  const side = $id('side');
  if (!rz || !side) return;
  rz.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || S.sideCollapsed) return;
    vResizeDragging = true;
    rz.classList.add('dragging');
    document.body.style.cursor = 'row-resize';
    const startY = e.clientY;
    const startH = $id('sideBottom').offsetHeight;
    const max = Math.max(96, side.clientHeight - 120);
    const move = (ev) => {
      if (!vResizeDragging) return;
      applySideBottomH(Math.min(max, startH + (startY - ev.clientY)));
    };
    const up = () => {
      if (!vResizeDragging) return;
      vResizeDragging = false;
      rz.classList.remove('dragging');
      document.body.style.cursor = '';
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    e.preventDefault();
  });
}
/* ==================== 侧栏精简＋窄窗自适应（R8b） ==================== */
function applySideCompact(c) {
  S.sideCompact = !!c;
  LS.set('sr_side_compact', S.sideCompact);
  document.body.classList.toggle('side-compact', S.sideCompact);
  const st = document.documentElement.style;
  if (S.sideCompact) st.setProperty('--side-w', '190px');
  else st.setProperty('--side-w', S.sideW + 'px');
  const b = $id('btnCompact');
  if (b) b.classList.toggle('active', S.sideCompact);
}
// 窄窗自动折叠：<640px 自动收（记 auto），回宽自动放；窄窗下手动拨过开关就不再代劳，直到回宽重置。
// R12c(c)：自动收/放只在边沿吐一次 toast（靠 sideAutoFolded 状态判定，不骚扰重复 resize）
let sideManualLock = false;
let sideAutoFolded = false;
function autoFoldSide() {
  // v1.9.2: 880px threshold (was 640). At 640px the reader was already squeezed:
  // reader-inner 544pt (34em) + side 260 + paddings > window -> tables clipped.
  const narrow = window.innerWidth < 880;
  if ($id('reader')) $id('reader').inert = !S.zen && narrow && !S.sideCollapsed;
  if (S.editing) updateSplitOption();
  $id('navScrim').hidden = S.zen || S.sideCollapsed || !narrow;
  if (!narrow) {
    sideManualLock = false;
    if (sideAutoFolded && S.sideCollapsed) applySideCollapsed(false);
    sideAutoFolded = false;
    return;
  }
  if (!sideManualLock && !S.sideCollapsed) { applySideCollapsed(true); sideAutoFolded = true; }
}
/* ==================== 窗口拖动 ==================== */
// WebView2 不认 CSS -webkit-app-region: drag（computed 生效但系统忽略，2026-08-06 实证），
// 必须 mousedown 同步调 startDragging()（Tauri 2 官方机制；capabilities 需 core:window:allow-start-dragging）。
// 交互区（按钮/链接/输入/窗口控制）跳过保留点击；actions 间隙可拖 = 顶栏大片空白都能拖窗口。
function bindWindowDrag() {
  const tb = document.querySelector('.topbar');
  if (!tb || !window.__TAURI__ || !window.__TAURI__.window) return;
  const win = window.__TAURI__.window.getCurrentWindow();
  tb.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (e.target.closest('button, a, input, select, textarea, .win-ctrl, .tab')) return;
    e.preventDefault();
    win.startDragging().catch(() => {});
  });
}

let resizeDragging = false;
function bindSideResizer() {
  const resizer = $id('sideResizer');
  const side = $id('side');
  if (!resizer || !side) return;
  let startAnchor = null;
  resizer.addEventListener('mousedown', (e) => {
    if (side.classList.contains('collapsed')) return;
    startAnchor = visibleParagraph();
    resizeDragging = true;
    side.classList.add('no-morph');
    resizer.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!resizeDragging) return;
    const w = Math.min(480, Math.max(180, e.clientX - side.getBoundingClientRect().left));
    applySideWidth(Math.round(w / 8) * 8);
  });
  window.addEventListener('mouseup', () => {
    if (resizeDragging) {
      resizeDragging = false;
      restoreParagraph(startAnchor); startAnchor = null;
      side.classList.remove('no-morph');
      resizer.classList.remove('dragging');
      document.body.style.cursor = '';
    }
  });
}

/* ==================== 设置面板 ==================== */
function applySettings() {
  // 主题降级：深色默认纯黑 obsidian，浅色默认中性白纸 neutral
  if (!PALETTES[S.theme] || !PALETTES[S.theme].includes(S.palette)) {
    S.palette = S.theme === 'dark' ? 'obsidian' : 'neutral';
    LS.set('sr_palette', S.palette);
  }
  document.documentElement.style.setProperty('--h1-size', S.h1Size + 'em');
  document.documentElement.style.setProperty('--body-size', S.bodySize + 'px');
  document.documentElement.style.setProperty('--code-size', S.codeSize + 'px');
  document.body.dataset.theme = S.theme;
  document.documentElement.dataset.pageStyle = S.pageStyle;
  document.documentElement.dataset.fontPreset = S.fontPreset;
  for (const button of $qa('[data-page-choice]')) {
    const selected = button.dataset.pageChoice === S.pageStyle;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  document.body.dataset.palette = S.palette;
  document.documentElement.dataset.palette = S.palette;
  document.documentElement.dataset.theme = S.theme;
  $id('setFontRead')?.classList.toggle('active', S.fontPreset === 'read');
  $id('setFontCode')?.classList.toggle('active', S.fontPreset === 'code');
  $id('setFontDemo')?.classList.toggle('active', S.fontPreset === 'demo');
  const fp = $id('valFontPreset');
  if (fp) {
    const pk = { read: 's.read.presetRead', code: 's.read.presetCode', demo: 's.read.presetDemo' }[S.fontPreset] || 's.read.presetRead';
    fp.textContent = t('s.read.presetDesc', { p: t(pk), h: S.h1Size.toFixed(2), b: S.bodySize, c: S.codeSize });
  }
  $id('setThemeDark')?.classList.toggle('active', S.theme === 'dark');
  $id('setThemeLight')?.classList.toggle('active', S.theme === 'light');
  // 主题图标 sun/moon 切换
  const tf = $q('#btnTheme use'); if (tf) tf.setAttribute('href', S.theme === 'dark' ? '#i-moon' : '#i-sun');
  applyTypography();
}

/* v1.7 排版:行高 / 正文字体。
 * v1.9.4:`--measure` 不再参与正文宽度 —— 宽度已由 CSS 统一为「阅读区减内边距」,
 * 整篇铺满、随窗口自适应(见 app.css 末尾 v1.9.4 段)。这里保留该变量是为了兼容
 * 既有存档与 r12d V09 的读取,但不再有样式消费它。行宽滑条一并撤掉(见 index.html)。 */
function applyTypography() {
  const st = document.documentElement.style;
  const lh = Math.min(2, Math.max(1.4, Number(S.lineH) || 1.7));
  st.setProperty('--measure', 'none');
  st.setProperty('--line-h', String(lh));
  document.body.classList.toggle('body-mono', S.bodyFont === 'mono');
  $id('setBodySans')?.classList.toggle('active', S.bodyFont !== 'mono');
  $id('setBodyMono')?.classList.toggle('active', S.bodyFont === 'mono');
  const lv = $id('setLineH'); if (lv) lv.value = String(lh);
  const lvl = $id('valLineH'); if (lvl) lvl.textContent = lh.toFixed(2);
}

/* v1.7 阅读增强三开关:专注 / 无干扰 / 代码块行号 */
function applyEnhance() {
  document.body.classList.toggle('focus-mode', !!S.focusMode);
  document.body.classList.toggle('immersive', !!S.zen);
  document.body.classList.toggle('no-code-ln', S.codeLn === false);
  for (const m of ['wash', 'underline', 'bare', 'plate']) {
    document.body.classList.toggle('code-' + m, S.codeStyle === m);
    $id('setCodeStyle' + m[0].toUpperCase() + m.slice(1))?.classList.toggle('active', S.codeStyle === m);
  }
  $id('setFocusOn')?.classList.toggle('active', !!S.focusMode);
  $id('setFocusOff')?.classList.toggle('active', !S.focusMode);
  $id('setZenOn')?.classList.toggle('active', !!S.zen);
  $id('setZenOff')?.classList.toggle('active', !S.zen);
  $id('setCodeLnOn')?.classList.toggle('active', S.codeLn !== false);
  $id('setCodeLnOff')?.classList.toggle('active', S.codeLn === false);
}
/* v1.8 浓度拆分(与 pebrel 对齐):**DWM 只做模糊,不承担浓度** —— 浓度全由页面层画。
 * 依据是同门产品的实测配方:`blur=acrylic` 首选 WinAppSDK DesktopAcrylicController(tint=0/luminosity=0),
 * 回落 WCA accent state 4 时 gradient_color = 0x01000000(alpha=1);两种都等于"纯模糊、不加底色",
 * 它那 0.45 的浓度完全来自自己画的壳色/卡底。我们照抄这条,顺带让滑条诚实:写多少就得到多少。
 * alpha 不取 0:部分 DWM 版本会直接跳过 alpha=0 的 accent,玻璃会整个消失(pebrel 也踩过,故写 1)。 */
const GLASS_DWM_ALPHA = 1; // /255 ≈ 0.4%,仅用来保住 accent 通道
function glassSplit(conc) {
  const total = Math.min(92, Math.max(5, Number(conc) || GLASS_CONC_DEFAULT));
  return { dwm: GLASS_DWM_ALPHA, css: Math.round(total) };
}
/* R12b 玻璃质感:S.glass 的数值由**氛围三档预设或浓度拖动条**写入(v1.8.16 起两者并存,写同一个 conc),
 * 本函数只负责落 CSS 变量 + 面板回显。
 * opaque=true 强制全不透明(开机首帧用,避开透明窗冷启动合成坑);平时走存储值。
 * S.glass.tintDraft 为内存草稿(取色器未点应用前),回显优先显示草稿,后端预览见 bindSettings。 */
function applyGlass(opaque) {
  if (!S.glass || typeof S.glass !== 'object') S.glass = migrateGlass(null);
  const on = opaque ? false : (S.glass.on !== false && !S.sysNoEffects);
  const num = (v, d, lo, hi) => { v = Number(v); if (!Number.isFinite(v)) v = d; return Math.min(hi, Math.max(lo, v)); };
  const conc = num(S.glass.conc, GLASS_CONC_DEFAULT, 5, 92);
  const text = num(S.glass.text, 100, 70, 100);
  const root = document.documentElement.style;
  document.documentElement.dataset.glass = on ? 'on' : 'off';
  document.body.dataset.glass = on ? 'on' : 'off';
  root.setProperty('--glass', (on ? glassSplit(conc).css : 100) + '%');
  root.setProperty('--text-opa', String(on ? text / 100 : 1));
  const halo = num(S.glass.halo, HALO_DEFAULT, 0, 100);
  root.setProperty('--halo-k', String(on ? halo / 100 : 0));
  // 整窗底色实时同步到 CSS 变量 --glass-tint（浅色主题且未自定义深色时默认跟随浅色底）
  const tintShown = (typeof S.glass.tint === 'string' && /^#[0-9a-fA-F]{6}$/.test(S.glass.tint)) ? S.glass.tint : GLASS_TINT_DEFAULT;
  if (S.theme === 'light' && tintShown.toLowerCase() === GLASS_TINT_DEFAULT) {
    root.setProperty('--glass-tint', 'var(--bg)');
  } else {
    root.setProperty('--glass-tint', tintShown);
  }
  // 2 选 1 材质卡高亮（纯黑实色 solid vs 黑晶磨砂 acrylic）
  const activeCard = on ? 'acrylic' : 'solid';
  $qa('#matCardGrid .mat-card').forEach((card) => card.classList.toggle('active', card.dataset.mat === activeCard));
  const fc = $id('frostControls');
  if (fc) fc.classList.toggle('is-solid', !on);
  $id('setGlassOn')?.classList.toggle('active', on);
  $id('setGlassOff')?.classList.toggle('active', !on);
  const mm = $id('setGlassMaterial'); if (mm) mm.value = on ? 'acrylic' : 'none';
  const hs = $id('setHalo'); if (hs) hs.value = String(halo);
  const hv = $id('valHalo'); if (hv) hv.textContent = (on ? halo : 0) + '%';
  const hg = $id('glassHaloVal'); if (hg) hg.textContent = (on ? halo : 0) + '%';
  const ti = $id('setGlassTint'); if (ti) ti.value = tintShown;
  const tv = $id('valGlassTint'); if (tv) tv.textContent = tintShown;
  const am = (typeof S.glass.atmos === 'string' && ATMOS_PRESETS[S.glass.atmos]) ? S.glass.atmos : 'medium';
  $id('setAtmosWeak')?.classList.toggle('active', am === 'weak');
  $id('setAtmosMedium')?.classList.toggle('active', am === 'medium');
  $id('setAtmosStrong')?.classList.toggle('active', am === 'strong');
  const cr = $id('setConc'); if (cr) cr.value = String(conc);
  const cv = $id('valConc'); if (cv) cv.textContent = (on ? conc : 100) + '%';
}
function glassDbg(evt) {
  try {
    if (localStorage.getItem('sr_glass_debug') !== '1') return;
    let a = [];
    try { a = JSON.parse(localStorage.getItem('sr_glass_dbg') || '[]'); } catch { a = []; }
    if (!Array.isArray(a)) a = [];
    a.push(Date.now() + ':' + evt);
    while (a.length > 60) a.shift();
    localStorage.setItem('sr_glass_dbg', JSON.stringify(a));
  } catch { /* 存储不可用则静默跳过 */ }
}
/* 2 选 1 材质后端直驱：纯黑实色 (on=false → none + CSS 100% 实色) / 黑晶磨砂 (on=true → acrylic) */
async function applyGlassMaterial(force, tintOverride) {
  if (!invoke) return;
  const g = (S.glass && typeof S.glass === 'object') ? S.glass : {};
  const isFrost = g.on !== false && !S.sysNoEffects;
  const material = isFrost ? 'acrylic' : 'none';
  const tintSrc = (typeof tintOverride === 'string' && /^#[0-9a-fA-F]{6}$/.test(tintOverride)) ? tintOverride : g.tint;
  const tint = (typeof tintSrc === 'string' && /^#[0-9a-fA-F]{6}$/.test(tintSrc)) ? tintSrc : GLASS_TINT_DEFAULT;
  const dark = S.theme !== 'light';
  const n = parseInt(tint.slice(1), 16);
  const alpha = glassSplit(Number(g.conc) || GLASS_CONC_DEFAULT).dwm;
  try {
    await invoke('set_glass_material', { material, r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha, dark, force: !!force });
    glassDbg('mat:' + material + ':ok');
  } catch (e) {
    glassDbg('mat:' + material + ':ERR');
    toast(t('toast.glassFail') + trErr(e));
  }
}
function renderPaletteSwatches() {
  const box = $id('paletteSwatches');
  if (!box) return;
  box.innerHTML = '';
  const names = { obsidian: 'pal.obsidian', charcoal: 'pal.charcoal', gruvbox: 'pal.gruvbox', neutral: 'pal.neutral', paper: 'pal.paper' };
  (PALETTES[S.theme] || []).forEach((p) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'swatch-card' + (S.palette === p ? ' active' : '');
    const dot = document.createElement('span');
    dot.className = 'swatch';
    dot.style.background = SWATCH_COLORS[p] || 'var(--accent)';
    const lbl = document.createElement('span');
    lbl.textContent = t(names[p] || p);
    card.appendChild(dot);
    card.appendChild(lbl);
    card.onclick = () => { S.palette = p; LS.set('sr_palette', p); applySettings(); renderPaletteSwatches(); };
    box.appendChild(card);
  });
}
/* Stitch v2.0 统一面板路由：设置与玻璃合一，点击「玻璃」直达玻璃与外观分区，彻底消除两套面板分裂 */
function showPanel(name, focusSecId) {
  const sp = $id('settingsPanel');
  const open = (name === 'settings' || name === 'glass');
  document.body.classList.toggle('settings-open', open);
  $id('btnSettings')?.classList.toggle('active', name === 'settings');
  $id('btnGlass')?.classList.toggle('active', name === 'glass');
  if (open) {
    closeDrawers();
    if (sp) {
      sp.hidden = false;
      $id('btnSettings')?.classList.add('active');
      $id('railSettings')?.classList.add('active');
      applySettings();
      renderPaletteSwatches();
      applyGlass(false);
      const targetId = focusSecId || (name === 'glass' ? 'sec-glass' : null);
      if (targetId) {
        $qa('#setNav .setpage-nav-item').forEach((x) => x.classList.toggle('active', x.dataset.target === targetId));
        const sec = $id(targetId);
        if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }
  } else {
    if (sp) sp.hidden = true;
    $id('btnSettings')?.classList.remove('active');
    $id('railSettings')?.classList.remove('active');
  }
  if (typeof layoutToolbar === 'function') layoutToolbar();
}
function isPanelOpen() {
  const sp = $id('settingsPanel');
  return !!(sp && !sp.hidden);
}
/* 设置页内搜索：中英别名过滤 + 自动定位首个命中分区，清空即还原 */
function filterSettings(q) {
  const query = String(q || '').trim().toLowerCase();
  const rows = $qa('#settingsPanel .set-row');
  const clearBtn = $id('btnSetSearchClear');
  if (clearBtn) clearBtn.hidden = !query;
  if (!query) {
    rows.forEach((r) => { r.hidden = false; });
    $qa('#settingsPanel .set-section').forEach((s) => { s.hidden = false; });
    return;
  }
  let firstSec = null;
  $qa('#settingsPanel .set-section').forEach((sec) => {
    let visible = 0;
    $qa('.set-row', sec).forEach((r) => {
      const hay = ((r.dataset.search || '') + ' ' + (r.textContent || '')).toLowerCase();
      const hit = query.split(/\s+/).every((tok) => tok && hay.includes(tok));
      r.hidden = !hit;
      if (hit) visible++;
    });
    sec.hidden = visible === 0;
    if (visible > 0 && !firstSec) firstSec = sec;
  });
  if (firstSec) {
    $qa('#setNav .setpage-nav-item').forEach((b) => b.classList.toggle('active', b.dataset.target === firstSec.id));
    firstSec.scrollIntoView({ block: 'start' });
  }
}
function bindSettings() {
  $id('btnSettings')?.addEventListener('click', () => {
    const p = $id('settingsPanel');
    showPanel(p && !p.hidden ? null : 'settings');
  });
  $id('btnSettingsClose')?.addEventListener('click', () => showPanel(null));
  // 左侧分类导航：点击滚动到对应分区
  $qa('#setNav .setpage-nav-item').forEach((b) => b.addEventListener('click', () => {
    $qa('#setNav .setpage-nav-item').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    const sec = $id(b.dataset.target);
    if (sec) sec.scrollIntoView({ block: 'start' });
  }));
  // 搜索框：输入过滤 + 清空还原
  $id('setSearch')?.addEventListener('input', (e) => filterSettings(e.target.value));
  $id('btnSetSearchClear')?.addEventListener('click', () => {
    const inp = $id('setSearch');
    if (inp) { inp.value = ''; filterSettings(''); inp.focus(); }
  });
  $id('setThemeDark')?.addEventListener('click', () => { S.theme = 'dark'; LS.set('sr_theme', 'dark'); applySettings(); renderPaletteSwatches(); applyGlass(false); applyGlassMaterial(true); });
  $id('setThemeLight')?.addEventListener('click', () => { S.theme = 'light'; LS.set('sr_theme', 'light'); applySettings(); renderPaletteSwatches(); applyGlass(false); applyGlassMaterial(true); });
  // R12b 字号预设：一点写三围并持久化（旧滑条已删，applySettings 只做回显）
  for (const option of $qa('[data-page-choice]')) {
    option.onclick = () => {
      const anchor = visibleParagraph();
      S.pageStyle = option.dataset.pageChoice;
      LS.set('sr_page_style', S.pageStyle);
      applySettings();
      if (S.editing) setEditLayout(defaultEditLayout());
      else restoreParagraph(anchor);
    };
  }
  const applyFontPreset = (k) => {
    const p = FONT_PRESETS[k]; if (!p) return;
    const anchor = visibleParagraph();
    S.fontPreset = k;
    S.h1Size = p.h1; S.bodySize = p.body; S.codeSize = p.code;
    LS.set('sr_font_preset', k);
    LS.set('sr_h1', S.h1Size); LS.set('sr_body', S.bodySize); LS.set('sr_code', S.codeSize);
    applySettings(); restoreParagraph(anchor);
  };
  $id('setFontRead')?.addEventListener('click', () => applyFontPreset('read'));
  $id('setFontCode')?.addEventListener('click', () => applyFontPreset('code'));
  $id('setFontDemo')?.addEventListener('click', () => applyFontPreset('demo'));
  // R12b 玻璃：真总开关 + 氛围预设 + 底色草稿三步走（选即预览→应用落盘→取消回滚）
  const glassOn = () => { if (!S.glass || typeof S.glass !== 'object') S.glass = migrateGlass(null); return S.glass; };
  $id('setGlassOn')?.addEventListener('click', () => { glassOn().on = true; LS.set('sr_glass', persistGlass()); applyGlass(false); applyGlassMaterial(true); });
  $id('setGlassOff')?.addEventListener('click', () => { glassOn().on = false; LS.set('sr_glass', persistGlass()); applyGlass(false); applyGlassMaterial(true); });
  const applyAtmos = (k) => {
    const p = ATMOS_PRESETS[k]; if (!p) return;
    const g = glassOn();
    g.atmos = k;
    g.conc = p.conc; g.text = p.text;   // v1.8:单一浓度;旧四路键已废,别再往存档里塞 undefined
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
    applyGlassMaterial(false); // conc 变了 DWM 份额跟着变,键不同必穿透去重
  };
  $id('setAtmosWeak')?.addEventListener('click', () => applyAtmos('weak'));
  $id('setAtmosMedium')?.addEventListener('click', () => applyAtmos('medium'));
  $id('setAtmosStrong')?.addEventListener('click', () => applyAtmos('strong'));
  // 浓度拖动条(v1.8.16,用户:「应该可以用滚拖动条来拖动透明度」):三档预设 = 快捷值,拖条 = 连续调节,
  // 两边都写同一个 SSOT(S.glass.conc);atmos 用 atmosOf 回算,按钮高亮才不撒谎。
  // 拖动只落 CSS 变量(glassSplit 的 dwm 恒 1,浓度已不影响 DWM 份额)→ 不调 applyGlassMaterial,免得每帧打后端。
  $id('setConc')?.addEventListener('input', (e) => {
    const g = glassOn();
    g.conc = Math.min(92, Math.max(5, Math.round(Number(e.target.value) || GLASS_CONC_DEFAULT)));
    g.atmos = atmosOf(g.conc);
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
  });
  // Stitch v2.0 整窗底色取色：选即实时生效并持久化，告别啰嗦的「应用/取消」两步按钮
  let tintPreviewTimer = 0;
  $id('setGlassTint')?.addEventListener('input', (e) => {
    const v = String(e.target.value || '');
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) return;
    const g = glassOn();
    g.tint = v;
    delete g.tintDraft;
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
    clearTimeout(tintPreviewTimer);
    tintPreviewTimer = setTimeout(() => { applyGlassMaterial(true, v); }, 120);
  });
  $id('btnTintReset')?.addEventListener('click', () => {
    const g = glassOn();
    g.tint = GLASS_TINT_DEFAULT;
    delete g.tintDraft;
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
    applyGlassMaterial(true);
  });
  // 2 选 1 材质视觉大卡联动：纯黑实色 (solid) vs 黑晶磨砂 (acrylic)
  $qa('#matCardGrid .mat-card').forEach((card) => card.addEventListener('click', () => {
    const mat = card.dataset.mat;
    const g = glassOn();
    if (mat === 'solid') {
      g.on = false;
      g.material = 'none';
    } else if (mat === 'acrylic') {
      g.on = true;
      g.material = 'acrylic';
    } else {
      return;
    }
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
    applyGlassMaterial(true);
  }));
  $id('setHalo')?.addEventListener('input', (e) => {
    glassOn().halo = Math.min(100, Math.max(0, Number(e.target.value) || 0));
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
  });
  $id('setGlassMaterial')?.addEventListener('change', (e) => {
    const g = glassOn();
    g.on = e.target.value === 'acrylic';
    g.material = g.on ? 'acrylic' : 'none';
    LS.set('sr_glass', persistGlass());
    applyGlass(false);
    applyGlassMaterial(true);
  });
  // 顶栏「玻璃」按钮直达统一设置工作台的「玻璃与外观」区
  $id('btnGlass')?.addEventListener('click', () => {
    const sp = $id('settingsPanel');
    const alreadyGlass = sp && !sp.hidden && $id('btnGlass')?.classList.contains('active');
    showPanel(alreadyGlass ? null : 'glass', 'sec-glass');
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isPanelOpen()) showPanel(null); });
}

/* ==================== 启动 ==================== */
function toast(msg) {
  const t = $id('toast');
  if (!t) return;
  t.textContent = msg; t.hidden = false;
  t.classList.add('show'); // R12c：.toast 默认 opacity:0，不加 show 永不可见（基线漏加，c/d 通知靠它）
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.classList.remove('show'); t.hidden = true; }, 2600);
}
function installDragEnterNative() {
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());
}
let rootSeq = 0, savingRoots = false;
async function loadLibraries() {
  try {
    const list = await invoke('load_roots');
    if (!Array.isArray(list)) throw Error('ROOTS_INVALID');
    S.roots = list; S.rootsInvalid = false; LS.set('sr_roots', list);
  } catch {
    S.rootsInvalid = true; toast(t('w.roots')); renderSide(); return false;
  }
  for (const entry of S.roots) { if (await loadRoot(entry)) return true; }
  return true;
}
async function registerFolder(rootMeta) {
  if (savingRoots) return busy();
  if (S.rootsInvalid && !(await loadLibraries())) return false;
  savingRoots = true;
  try {
    if (!(await loadRoot(rootMeta))) return false;
    const roots = [rootMeta, ...S.roots.filter(r => normPath(r.path) !== normPath(rootMeta.path))];
    await invoke('save_roots', { roots });
    S.roots = roots; LS.set('sr_roots', roots); renderSide(); return true;
  } catch (e) { toast(t('w.writeFailed') + ' ' + trErr(e)); return false; }
  finally { savingRoots = false; }
}
async function onOpenFolder() {
  const p = await invoke('pick_folder').catch(() => null);
  if (!p) return false;
  return registerFolder({ id: 'r' + Date.now(), name: p.name, path: p.path });
}
async function loadRoot(rootMeta) {
  const seq = ++rootSeq;
  try {
    const scan = await invoke('list_md_tree', { root: rootMeta.path });
    if (seq !== rootSeq) return false;
    if (S.offlineRoot?.path === rootMeta.path) S.offlineRoot = null;
    S.root = { scan, rootPath: rootMeta.path, name: rootMeta.name };
    setView('tree'); syncWorkspace(); return true;
  } catch (e) {
    if (seq === rootSeq) { S.offlineRoot = rootMeta; renderSide(); toast(t('toast.readDirFail') + trErr(e)); }
    return false;
  }
}
async function pickOpenFile() {
  if (!invoke) return;
  const f = await invoke('pick_file').catch(() => null);
  if (f) openExternal(f.path);
}

/* Reading and writing share the same document state, not the same rendered DOM.
 * The source textarea stays native: no editor framework and no web dependencies. */
let previewTimer = 0, editLayout = 'source', previewVersion = -1, progressFrame = 0;
let mirrorFrame = 0;
function scrollBehavior() { return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'; }
function ignoreGlobalKey(e) {
  return e.defaultPrevented || e.isComposing || exiting || !!document.querySelector('dialog[open]');
}
function readerProgress() {
  const rd = $id('readerInner'), range = rd.scrollHeight - rd.clientHeight;
  return range > 1 ? Math.round(Math.max(0, Math.min(1, rd.scrollTop / range)) * 100) : 100;
}
function updateProgress() {
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    const el = $id('readProgress');
    if (!el || !S.cur || S.editing) return;
    const pct = readerProgress() + '%';
    el.querySelector('b').style.width = pct;
    el.querySelector('output').textContent = pct;
    const rail = $id('chapterRail');
    const steps = [...rail.children];
    if (!steps.length) return;
    const y = $id('readerInner').getBoundingClientRect().top + 52;
    let k = 0;
    steps.forEach((b, i) => {
      const target = document.getElementById(b.dataset.jump);
      if (target && (target.getBoundingClientRect().top <= y || pct === '100%')) k = i;
    });
    steps.forEach((b, i) => { b.classList.toggle('active', k === i); b.setAttribute('aria-current', k === i ? 'location' : 'false'); });
  });
}
function renderChapterRail() {
  const el = $id('chapterRail'); el.replaceChildren();
  const chapters = S.toc.filter(h => h.level <= 2);
  if (chapters.length > 1 && chapters.length <= 10) {
    for (const h of chapters) {
      const b = document.createElement('button');
      b.dataset.jump = h.id; b.title = h.text; b.setAttribute('aria-label', h.text);
      b.onclick = () => jumpToAnchor(h.id); el.append(b);
    }
  }
  updateProgress();
}
function syncWorkspace() {
  const tab = activeTab(), writing = !!tab && S.editing;
  $id('workbench').hidden = !writing; $id('editMode').hidden = !writing;
  $id('dockRead').disabled = !tab;
  $id('dockRead').setAttribute('aria-pressed', String(!writing));
  $id('dockEdit').setAttribute('aria-label', t(writing ? 'edit.save' : 'edit.edit'));
  $id('dockSaveAs').setAttribute('aria-label', t('file.saveAs'));
  $id('dockRead').classList.toggle('active', !writing && !!tab);
  $id('dockSaveAs').hidden = !writing;
  $id('dockExport').disabled = !tab;
  $id('readProgress').hidden = $id('chapterRail').hidden = !tab || writing;
  $id('diskChanged').hidden = !tab?.stale;
  $id('topFavorite').setAttribute('aria-pressed', String(!!tab && isFavorited(tab.abs)));
  $id('topCreate').disabled = !S.root;
  if (!tab) return;
  const dot = $q('#tabBar .active .tab-dirty');
  if (dot) dot.hidden = !dirtyTab(tab);
  const state = $id('workState');
  const key = tab.saving ? 'w.saving' : tab.stale ? 'w.stale' : dirtyTab(tab) ? 'w.edit' : 'w.saved';
  if (state.textContent !== t(key)) state.textContent = t(key);
  state.dataset.state = key.split('.')[1];
  if (writing) {
    const fmt = tab.format;
    $id('textFormat').textContent = fmt ? fmt.encoding + '   ' + (fmt.crlf ? 'CRLF' : 'LF') + '   ' + (fileName(tab.abs).split('.').pop() || '').toUpperCase() : '';
    redrawMirror();
  } else updateProgress();
}
function redrawMirror() {
  if (mirrorFrame) return;
  mirrorFrame = requestAnimationFrame(() => {
    mirrorFrame = 0;
    const ed = $id('editor'), m = $id('editMirror'), pad = ed.parentElement;
    if (!S.editing || !ed.clientWidth) return;
    const large = ed.value.length > 110000;
    const before = ed.value.slice(0, ed.selectionStart);
    const line = 1 + (before.match(/\n/g) || []).length;
    $id('caretPos').textContent = 'Ln ' + line + ',  Col ' + (ed.selectionStart - before.lastIndexOf('\n'));
    if (large || (ed.value.match(/\n/g) || []).length > 1800) {
      pad.classList.remove('numbered'); m.replaceChildren(); return;
    }
    pad.classList.add('numbered');
    m.style.width = ed.clientWidth + 'px';
    if (m.docText !== ed.value || !m.children.length) {
      m.docText = ed.value;
      const frag = document.createDocumentFragment();
      for (const row of ed.value.split('\n')) {
        const r = document.createElement('div');
        r.className = /^#{1,6}\s/.test(row) ? 'src-title' : /^>\s/.test(row) ? 'src-quote' : /^!?\[.+\]\(/.test(row) ? 'src-link' : '';
        r.textContent = row || '\u200b'; frag.append(r);
      }
      m.replaceChildren(frag);
    }
    m.querySelector('.line-now')?.classList.remove('line-now');
    m.children[line - 1]?.classList.add('line-now');
    m.style.transform = 'translateY(' + -ed.scrollTop + 'px)';
  });
}
function canSplitEdit() {
  return innerWidth >= 1020 && $id('reader').clientWidth >= 760;
}
function defaultEditLayout() {
  return S.pageStyle === 'studio' && canSplitEdit() ? 'split' : 'source';
}
function updateSplitOption() {
  const available = canSplitEdit();
  $q('#editMode [data-layout="split"]').hidden = !available;
  if (!available && S.editing && editLayout === 'split') setEditLayout('source');
}
function setEditLayout(layout) {
  editLayout = layout === 'split' && !canSplitEdit() ? 'source' : layout;
  $id('workbench').dataset.view = editLayout;
  $qa('[data-layout]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.layout === editLayout)));
  redrawMirror();
  schedulePreview(true);
}
function schedulePreview(immediate = false) {
  clearTimeout(previewTimer);
  const tab = activeTab(), gen = versionOf(tab);
  if (!S.editing || !tab) return;
  previewTimer = setTimeout(() => {
    if (!current(tab) || !S.editing || gen !== versionOf(tab)) return;
    const md = $id('editor').value;
    renderStatusBar(md);
    if (editLayout === 'source') return;
    const preview = $id('draftPreview');
    $id('manualPreview').hidden = immediate || md.length <= 110000;
    if (!immediate && md.length > 110000) return;
    if (previewVersion === gen && preview.documentOwner === tab && !immediate) return;
    const top = preview.documentOwner === tab ? preview.scrollTop : 0;
    const { body } = createArticle(md, tab.abs);
    body.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
    preview.replaceChildren(body);
    preview.scrollTop = top; preview.documentOwner = tab; previewVersion = gen;
  }, immediate ? 0 : 170);
}
function formatSelection(kind) {
  const ed = $id('editor');
  if (!S.editing || ed.readOnly || exiting) return;
  const a = ed.selectionStart, b = ed.selectionEnd, start = ed.value.lastIndexOf('\n', a - 1) + 1;
  pushUndo(ed.value);
  if (kind === 'bold') {
    ed.setRangeText('**' + ed.value.slice(a, b) + '**', a, b, 'select'); ed.setSelectionRange(a + 2, b + 2);
  } else ed.setRangeText(kind === 'heading' ? '## ' : '> ', start, start, 'end');
  prevEditValue = ed.value; recomputeDirty(); ed.focus();
}
async function returnToReading() {
  const tab = activeTab();
  if (!S.editing || !tab || !await confirmLeaveEdit() || !current(tab)) return;
  if (S.editing) { stashHist(); leaveEdit(); }
  tab.editing = false; tab.draft = null; tab.editDirty = false;
  renderMarkdown(tab.raw, tab.abs); renderTabs();
  if (tab.stale) refreshCurrent(true);
}
function wire() {
  $id('topCreate').onclick = () => newDoc();
  $id('sidebarOpen').onclick = onOpenFolder;
  $id('sidebarSettings').onclick = $id('previewFont').onclick = () => $id('btnSettings').click();
  $id('topFavorite').onclick = () => { if (S.cur) { toggleFavorite(S.cur.abs); syncWorkspace(); if (S.view === 'tree') renderSide(); } };
  $id('navScrim').onclick = () => applySideMode('rail');
  $id('sourceUndo').onclick = doUndo; $id('sourceRedo').onclick = doRedo;
  $id('dockRead').onclick = returnToReading;
  $id('dockSaveAs').onclick = saveAsDoc;
  $id('dockExport').onclick = () => exportCurrentHtml();
  $id('diskChanged').onclick = () => S.editing ? saveTab(activeTab(), true) : refreshCurrent();
  $id('manualPreview').onclick = () => schedulePreview(true);
  $id('draftPreview').addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (a) { e.preventDefault(); const path = a.getAttribute('href'); if (/^https?:\/\//i.test(path) && invoke) invoke('open_any', { path }).catch(() => {}); }
  });
  $qa('[data-layout]').forEach(el => { el.onclick = () => setEditLayout(el.dataset.layout); });
  $qa('[data-format]').forEach(el => { el.onclick = () => formatSelection(el.dataset.format); });
  ['keyup', 'click', 'select', 'selectionchange', 'compositionend'].forEach(key => $id('editor').addEventListener(key, redrawMirror));
  $id('editor').addEventListener('scroll', () => { $id('editMirror').style.transform = 'translateY(' + -$id('editor').scrollTop + 'px)'; }, { passive: true });
  new ResizeObserver(redrawMirror).observe($id('editor'));
  new ResizeObserver(updateSplitOption).observe($id('reader'));
  $id('btnOpenFolder').addEventListener('click', onOpenFolder);
  $id('sideEmptyOpenFolder')?.addEventListener('click', onOpenFolder);
  $id('btnOpenFile').addEventListener('click', pickOpenFile);
  $id('btnMenuRevealFolder')?.addEventListener('click', () => { closeDrawersSafe(); revealInFolder(); });
  $id('btnMenuCopyPath')?.addEventListener('click', () => { closeDrawersSafe(); copyFilePath(); });
  $id('btnMenuLoadParent')?.addEventListener('click', () => { closeDrawersSafe(); loadParentDirToSide(); });
  $id('btnDocInfo')?.addEventListener('click', (e) => { e.stopPropagation(); openDrawer('docInfoPop', e.currentTarget); });
  $id('dipReveal')?.addEventListener('click', () => { closeDrawersSafe(); revealInFolder(); });
  $id('dipCopy')?.addEventListener('click', () => { closeDrawersSafe(); copyFilePath(); });
  $id('dipLoadDir')?.addEventListener('click', () => { closeDrawersSafe(); loadParentDirToSide(); });
  $qa('#shadowRail [data-rail-view]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.railView;
    if (!v) return;
    setView(v);
    applySideMode('expanded');
  }));
  $id('railReveal')?.addEventListener('click', () => revealInFolder());
  $id('railEdit')?.addEventListener('click', () => { if (!S.cur) return; if (S.editing) saveEdit(); else enterEdit(); });
  $id('railSettings')?.addEventListener('click', () => {
    const p = $id('settingsPanel');
    showPanel(p && !p.hidden ? null : 'settings');
  });
  $id('btnCollapseSide')?.addEventListener('click', () => applySideMode('rail'));
  $id('btnHideSide')?.addEventListener('click', () => applySideMode('hidden'));
  $id('btnHideRail')?.addEventListener('click', () => applySideMode('hidden'));
  $qa('#sideTabs .side-tab').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.sideView) setView(b.dataset.sideView);
  }));
  $qa('#prismDock [data-dock-view]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.dockView;
    if (!v) return;
    if (S.sideMode === 'expanded' && S.view === v) { applySideMode('rail'); return; }
    setView(v);
    applySideMode('expanded');
  }));
  $id('dockReveal')?.addEventListener('click', () => revealInFolder());
  $id('dockCopyPath')?.addEventListener('click', () => copyFilePath());
  $id('dockEdit')?.addEventListener('click', () => { if (!S.cur) return; if (S.editing) saveEdit(); else enterEdit(); });
  $id('dockFind').addEventListener('click', () => { if (S.editing) return openEditFind(); if (isFindOpen()) closeFind(); else openFind(); });
  $id('dockFav')?.addEventListener('click', () => { if (S.cur) toggleFavorite(S.cur.abs); });
  $id('dockPin')?.addEventListener('click', () => applyDockPin(!S.dockPinned));
  $id('setDockPinOn')?.addEventListener('click', () => applyDockPin(true));
  $id('setDockPinOff')?.addEventListener('click', () => applyDockPin(false));
  $id('btnTheme')?.addEventListener('click', () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; LS.set('sr_theme', S.theme); applySettings(); renderPaletteSwatches(); applyGlass(false); applyGlassMaterial(true); });
  $id('btnTree').addEventListener('click', () => { setView('tree'); applySideCollapsed(false); });
  $id('btnToc').addEventListener('click', () => { setView('toc'); applySideCollapsed(false); });
  $id('btnMap')?.addEventListener('click', () => { setView('map'); applySideCollapsed(false); });
  $id('btnBackToTree').addEventListener('click', () => setView('tree'));
  $id('btnFavDoc').addEventListener('click', () => { if (S.cur) toggleFavorite(S.cur.abs); });
  $id('btnRefresh')?.addEventListener('click', refreshCurrent);
  $id('btnNewDoc')?.addEventListener('click', () => { closeDrawersSafe(); newDoc(); });
  $id('btnSaveAs')?.addEventListener('click', () => { closeDrawersSafe(); saveAsDoc(); });
  $id('btnRenameDoc')?.addEventListener('click', () => { closeDrawersSafe(); renameDoc(); });
  $id('btnDeleteDoc')?.addEventListener('click', () => { closeDrawersSafe(); deleteDoc(); });
  $id('btnCheckUpdate')?.addEventListener('click', async () => {
    const m = await checkUpdate(true);
    if (m) { setUpdateBadge(true, m.version); await promptUpdate(m); }
    else setUpdateBadge(false);
  });
  // 状态文字本身就是更新版的入口(标记只是"有个新版",这里点一下直接开安装弹窗)
  $id('updState')?.addEventListener('click', () => { if (updKnown) promptUpdate(updKnown); });
  // 打字机模式(编辑侧滚动跟随)
  $id('setTypewriterOn')?.addEventListener('click', () => applyTypewriter(true));
  $id('setTypewriterOff')?.addEventListener('click', () => applyTypewriter(false));
  applyTypewriter(LS.get('sr_typewriter') === '1');
  applyRestoreTabs(S.restoreTabs);
  $id('setRestoreOn')?.addEventListener('click', () => applyRestoreTabs(true));
  $id('setRestoreOff')?.addEventListener('click', () => applyRestoreTabs(false));
  scheduleUpdateCheck();
  $id('btnEdit')?.addEventListener('click', () => { if (!S.cur) return; if (S.editing) saveEdit(); else enterEdit(); });
  $id('btnUndo')?.addEventListener('click', () => { if (S.editing) doUndo(); });
  $id('btnRedo')?.addEventListener('click', () => { if (S.editing) doRedo(); });
  $id('editor')?.addEventListener('keydown', (e) => {
    if (e.isComposing || exiting) return;
    if (e.key === 'Tab' && !(e.ctrlKey || e.metaKey || e.altKey)) {
      e.preventDefault();
      const ed = $id('editor');
      const s = ed.selectionStart, en = ed.selectionEnd;
      if (!e.shiftKey && s === en) {
        ed.setRangeText('  ', s, en, 'end');
      } else {
        // 跨行选区:整块缩进 / 反缩进
        const val = ed.value;
        const lineStart = val.lastIndexOf('\n', s - 1) + 1;
        let lineEnd = val.indexOf('\n', en);
        if (lineEnd === -1) lineEnd = val.length;
        const block = val.slice(lineStart, lineEnd);
        const next = block
          .split('\n')
          .map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l))
          .join('\n');
        ed.setRangeText(next, lineStart, lineEnd, 'select');
      }
      // setRangeText 不触发 input 事件,手动记一步历史 + 点脏
      recomputeDirty();
      pushUndo(prevEditValue);
      prevEditValue = ed.value;
      syncWorkspace();
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
    else if (k === 'y') { e.preventDefault(); doRedo(); }
    else if (k === 's') { e.preventDefault(); e.stopPropagation(); if (e.shiftKey) saveAsDoc(); else saveEdit(); }
    else if (k === 'h' || k === 'f') { e.preventDefault(); openEditFind(); }
  });
  $id('editor')?.addEventListener('compositionstart', () => { lastHistT = 0; });
  $id('editor')?.addEventListener('compositionend', () => { lastHistT = 0; schedulePreview(); });
  $id('editor')?.addEventListener('input', e => {
    if (histLock || !S.editing) return;
    recomputeDirty(); pushUndo(prevEditValue, e.inputType || 'insertText'); prevEditValue = $id('editor').value;
    typewriterFollow();
  });
  // 光标移动(点选/方向键/回车)也要跟随:打字机模式下这几条路径同样会跑出视口
  ['keyup', 'click', 'select'].forEach((ev) => $id('editor')?.addEventListener(ev, () => typewriterFollow()));
  $id('btnSideToggle').addEventListener('click', toggleSide);
  $id('btnSide')?.addEventListener('click', toggleSide);
  $id('btnCompact')?.addEventListener('click', () => applySideCompact(!S.sideCompact));
  // 下拉抽屉：触发按钮 + 点击外部/Escape 关闭
  $qa('[data-drawer]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); openDrawer(b.dataset.drawer, b); }));
  // R12c(e)：右键菜单——文件树文件（打开/收藏）、收藏（取消收藏）、最近（移除），委托绑定防重建丢失
  $id('sideBody')?.addEventListener('contextmenu', (e) => {
    const hitEl = e.target.closest('.tree-item.file');
    if (!hitEl) return;
    e.preventDefault();
    const rel = hitEl.dataset.rel;
    const abs = absOfRel(rel);
    if (!abs) return;
    const fav = isFavorited(abs);
    const target = { abs, relPos: rel, rootPath: S.root.rootPath };
    showCtxMenu(e.clientX, e.clientY, [
      { label: t('ctx.open'), fn: () => openInRoot(rel) },
      { label: t('file.revealFolder'), fn: () => revealInFolder(abs) },
      { label: t('file.copyPath'), fn: () => copyFilePath(abs) },
      { label: t('file.rename'), fn: () => renameDoc(target) },
      { label: t('ctx.delete'), fn: () => deleteDoc(target) },
      { label: t('ctx.newDoc'), fn: () => newDoc() },
      fav ? { label: t('ctx.unfav'), fn: () => toggleFavorite(abs) } : { label: t('ctx.fav'), fn: () => toggleFavorite(abs) },
    ]);
  });
  $id('docFavs')?.addEventListener('contextmenu', (e) => {
    const hitEl = e.target.closest('.drawer-item');
    if (!hitEl || !hitEl.dataset.abs) return;
    e.preventDefault();
    const abs = hitEl.dataset.abs;
    showCtxMenu(e.clientX, e.clientY, [
      { label: t('ctx.open'), fn: () => openExternal(abs) },
      { label: t('file.revealFolder'), fn: () => revealInFolder(abs) },
      { label: t('file.copyPath'), fn: () => copyFilePath(abs) },
      { label: t('ctx.unfav'), fn: () => { S.favorites = S.favorites.filter((f) => f !== abs); LS.set('sr_favorites', S.favorites); refreshFavDocBtn(); renderDocDrawer(); } },
    ]);
  });
  const ctxRecent = (boxId) => $id(boxId)?.addEventListener('contextmenu', (e) => {
    const hitEl = e.target.closest('.drawer-item, .side-recent');
    if (!hitEl || !hitEl.dataset.abs) return;
    e.preventDefault();
    const abs = hitEl.dataset.abs;
    showCtxMenu(e.clientX, e.clientY, [
      { label: t('ctx.open'), fn: () => openExternal(abs) },
      { label: t('file.revealFolder'), fn: () => revealInFolder(abs) },
      { label: t('file.copyPath'), fn: () => copyFilePath(abs) },
      { label: t('file.loadParent'), fn: () => loadParentDirToSide(abs) },
      { label: t('ctx.forget'), fn: () => { S.recent = S.recent.filter((r) => r !== abs); LS.set('sr_recent', S.recent); renderRecent(); renderDocDrawer(); } },
    ]);
  });
  ctxRecent('docRecent');
  ctxRecent('recentList');
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#ctxMenu')) closeCtxMenu(); // 右键菜单：点空白即关（项内点击由 onclick 自关）
    if (e.target.closest('.menu-item')) { closeDrawers(); return; }
    if (!drawerOpen) return;
    if (e.target.closest('.drawer') || e.target.closest('[data-drawer]')) return;
    closeDrawers();
  });
  // 单一 Esc：抽屉 + 任一面板一起关（单例路由 showPanel 全关；R12c(e)：右键菜单同车，不另起监听）
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeCtxMenu(); closeDrawers(); showPanel(null); closeEditFind(); } });
  // R7 标签页快捷键:Ctrl+W 关当前,Ctrl+Tab / Ctrl+Shift+Tab 轮切(浏览器同感;编辑框内同样生效)
  document.addEventListener('keydown', (e) => {
    if (ignoreGlobalKey(e) || !(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'w') { e.preventDefault(); if (S.activeKey) closeTab(S.activeKey); }
    else if (k === 'tab') { e.preventDefault(); cycleTab(e.shiftKey ? -1 : 1); }
    else if (S.editing && k === 's' && !e.shiftKey) { e.preventDefault(); saveEdit(); }
    else if (S.editing && k === 'h') { e.preventDefault(); openEditFind(); }
    else if (k === 'n' && !e.shiftKey) { e.preventDefault(); newDoc(); }
    else if (k === 'o' && !e.shiftKey) { e.preventDefault(); pickOpenFile(); }
    else if (k === 'o' && e.shiftKey) { e.preventDefault(); onOpenFolder(); }
    else if (k === 'r' && e.shiftKey) { e.preventDefault(); revealInFolder(); }
    else if (k === 's' && e.shiftKey) { e.preventDefault(); saveAsDoc(); }
  });
  // F2 重命名 / Delete 删除(只在非编辑态生效:编辑框里的 F2、Delete 是文本操作)
  document.addEventListener('keydown', (e) => {
    if (S.editing || ignoreGlobalKey(e) || e.target?.closest?.('input,textarea,select,[contenteditable],dialog')) return;
    const rel = e.target?.closest?.('.tree-item.file')?.dataset?.rel;
    const target = rel && S.root ? { abs: absOfRel(rel), relPos: rel, rootPath: S.root.rootPath } : undefined;
    if (e.key === 'F2') { e.preventDefault(); renameDoc(target); }
    else if (e.key === 'Delete' && (S.cur || target)) { e.preventDefault(); deleteDoc(target); }
  });
  $id('setTbIcon')?.addEventListener('click', () => { S.toolbarMode = 'icon'; LS.set('sr_tb_mode', 'icon'); applyToolbarMode(); });
  $id('setTbText')?.addEventListener('click', () => { S.toolbarMode = 'text'; LS.set('sr_tb_mode', 'text'); applyToolbarMode(); });
  $id('btnFileAssoc')?.addEventListener('click', async () => {
    try { await invoke('open_default_apps_settings'); } catch (e) { toast(t('toast.sysSettingsFail') + e); return; }
    toast(t('toast.sysSettingsOpened'));
    refreshFileAssoc();
  });
  $id('readerInner').addEventListener('scroll', () => {
    clearTimeout(rememberScroll._t);
    updateProgress();
    const tab = activeTab();
    rememberScroll._t = setTimeout(() => { if (current(tab) && !S.editing) { rememberScroll(); highlightCurrentToc(); } }, 120);
  });
  bindDragDrop();
  installDragEnterNative();
  bindWinCtrl();
  bindWindowDrag();
  bindSideResizer();
  bindSideVResizer();
  bindSettings();
  // resize 结束后重排工具栏溢出（纯 layoutToolbar，不做 opacity 合成层 hack——
  // 透明窗时代该 hack 轻触合成层强制刷新；实色窗（transparent:false）下它反而
  // 触发 WebView2 合成层损坏：正文/按钮大面积不绘制，只剩旧帧残影，2026-08-05 实证）
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer._t);
    resizeTimer._t = setTimeout(() => { layoutToolbar(); autoFoldSide(); }, 120);
  });
}

/* 文件关联：按钮只打开系统"默认应用"页（OS 禁止静默自设默认）；状态只读展示 */
async function refreshFileAssoc() {
  const el = $id('fileAssocStatus'); if (!el || !invoke) return;
  try {
    const r = await invoke('get_md_default');
el.textContent = r && r.isTmmd ? t('assoc.self') : (r && r.progId ? r.progId : t('assoc.unknown'));
  } catch { el.textContent = t('assoc.unreadable'); }
}
async function boot() {
  pushLangToShell(currentLang());   // 冷启动第一件事:让原生壳用对语言(托盘/对话框)
  // 版本号（R7b：顶栏品牌字已撤，版本只在设置菜单显示；浏览器预览降级为空）
  try {
    const v = await window.__TAURI__.app.getVersion();
    const sv = $id('settingsVer');
    if (sv) sv.textContent = v ? 'TMMD v' + v : 'TMMD';
  } catch { /* 非 Tauri 环境 */ }
  if (!LS.get('sr_v2_acrylic_migrated', null)) {
    LS.set('sr_v2_acrylic_migrated', 1);
    if (S.theme === 'dark' && (S.palette === 'gruvbox' || S.palette === 'charcoal')) {
      S.palette = 'obsidian';
      LS.set('sr_palette', 'obsidian');
    }
    if (S.glass && (S.glass.tint === '#26282e' || !S.glass.tint)) {
      S.glass.tint = GLASS_TINT_DEFAULT;
      if (S.glass.conc === 40) S.glass.conc = GLASS_CONC_DEFAULT;
      LS.set('sr_glass', persistGlass());
    }
  }
  if (S.glass && S.glass.on !== false && S.glass.material !== 'acrylic') {
    S.glass.material = 'acrylic';
    LS.set('sr_glass', persistGlass());
  }
  applySettings();
  renderPaletteSwatches();
  applySideWidth(S.sideW);
  applySideMode(S.sideMode);
  applySideCompact(!!S.sideCompact);
  applyDockPin(S.dockPinned);
  autoFoldSide();
  applySideBottomH(S.sideBottomH);
  renderRecent();
  applyToolbarMode();
  refreshFileAssoc();
  wire();
  initV17();   // v1.7:排版/增强/i18n/查找/搜索/导出/系统回落/文件监听
  // R3 失焦重放（修正版）：blur 时不动手——DWM 失活期写 backdrop 属性会丢渲染，写了也白写；
  // 只在 focus 回来后 300ms 全序列重放一次，等 DWM 走完激活再落 backdrop。直透无材质可丢，不受影响。
  // 非 Tauri 环境静默跳过。
  let glassRefocusTimer = 0;
  try {
    if (winApi && typeof winApi.onFocusChanged === 'function') winApi.onFocusChanged((ev) => {
      const focused = !!((ev && typeof ev === 'object' && 'payload' in ev) ? ev.payload : ev);
      glassDbg('focus:' + focused);
      if (!focused) return;
      clearTimeout(glassRefocusTimer);
      glassRefocusTimer = setTimeout(() => { applyGlassMaterial(true); }, 300);
    }).catch(() => {});
  } catch { /* 非 Tauri 环境 */ }
  glassDbg('boot:' + ((S.glass && S.glass.material) || '?'));
  // W3 开机延迟应用：首帧先全不透明（避开透明窗冷启动合成坑），450ms 后再落用户玻璃值（含材质 + 底色 tint）
  applyGlass(true);
  setTimeout(() => { applyGlass(false); applyGlassMaterial(true); }, 450);
  // 字体加载会改变按钮宽度，加载完成后重排溢出
  setTimeout(layoutToolbar, 300);
  window.addEventListener('load', layoutToolbar);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => layoutToolbar());
  if (!invoke) { toast(t('toast.needDesktop')); return; }
  await loadLibraries();
  /* 干净启动是默认(用户 2026-11-09 要求):上次那排标签留在 localStorage 里不动,
   * 但这次不摆回来 —— 左边「最近打开」本身就是历史入口,不需要拿标签栏当历史用。
   * 想恢复旧行为:设置 → 启动时还原来开的标签页。外链/命令行打开的文件照旧走 pending_open。 */
  if (S.restoreTabs) await restoreTabs();
  else {
    /* 干净模式:会话根本没加载(S.tabs 起步就是空),这里只把空态画出来。
     * 不能在这里硬清 S.tabs —— 启动瞬间已有文件被打开(双击 .md / 命令行 / pending_open)时,
     * 那样会连它一起清掉,用户点了文件却看不到任何东西。 */
    renderTabs();
    if (!S.tabs.length) renderEmpty();
  }
  if (listen) {
    try {
      await listen('open-file', e => { if (e && typeof e.payload === 'string') openExternal(e.payload); });
      await listen('close-requested', () => requestExit().catch(e => toast(trErr(e))));
    } catch (e) { toast(trErr(e)); }
  }
  try {
    const pending = await invoke('pending_open');
    for (const path of Array.isArray(pending) ? pending : [pending]) {
      if (typeof path === 'string' && path) await openExternal(path);
    }
  } catch {}
}
document.addEventListener('DOMContentLoaded', boot);

/* ============================================================================
 * v1.7.0 · 阅读增强层
 * 依据:docs/2026-10-24-竞品与差距分析.md
 *  i18n(zh/en/ja) · 脚注 · 代码块复制与行号 · 文内查找(Ctrl+F) · 库级全文搜索
 *  专注/无干扰 · 导出 HTML 与打印 · 系统透明效果回落 · 外部文件变更监听
 * 说明:本段只新增函数;既有函数体仅动 renderMarkdown / renderSide / setView 三处挂点。
 * ==========================================================================*/

/* ---------------- i18n ---------------- */
const LANGS = ['zh', 'en', 'ja'];
// 键 → [中文, English, 日本語]
const I18N = {
  'w.saving': ["正在保存…","Saving…","保存中…"],
  'w.saved': ["已保存","Saved","保存済み"],
  'w.edit': ["未保存","Unsaved","未保存"],
  'w.read': ["阅读","Read","読む"],
  'w.source': ["原文","Source","原稿"],
  'w.preview': ["预览","Preview","プレビュー"],
  'w.split': ["对照","Split","並べる"],
  'w.local': ["仅本地","Local","ローカル"],
  'w.stale': ["磁盘有新版本","File changed","外部で変更"],
  'w.external': ["对比版本","Compare","比較する"],
  'w.keep': ["保留两份","Keep both","両方残す"],
  'w.back': ["继续编辑","Keep editing","編集を続ける"],
  'w.disk': ["磁盘版本","On disk","ディスク"],
  'w.mine': ["我的草稿","My draft","現在の下書き"],
  'w.line': ["第 {n} 行起","From line {n}","{n} 行目から"],
  'w.confirm': ["原文件中的外部修改将被你的草稿替换。","The draft will replace the external changes on disk.","外部からの変更を下書きで上書きします。"],
  'w.copyDone': ["副本已保存：{name}。原文件未改动。","Saved a copy: {name}. Original untouched.","コピーを保存：{name}。原本は変更されていません。"],
  'w.changed': ["内容又有变化，请核对最新版本。","Changed again. Review the latest version.","さらに変更されました。再度ご確認ください。"],
  'w.busy': ["文稿操作尚未完成，请稍后再试。","A file operation is in progress. Try again shortly.","ファイル操作の完了後にやり直してください。"],
  'w.asDraft': ["导出当前草稿，不会写回原文件。","Export the current draft without saving the original.","下書きを書き出します。元のファイルは変更しません。"],
  'w.conflict': ["原稿与磁盘上的文件不同","The file changed on disk","ファイルが外部で変更されました"],
  'w.keepHint': ["保留两份会在原目录另存一份草稿，原文件不变。","Keep both creates a separate draft beside the unchanged original.","両方残すと元のファイルを変更せず下書きを同じフォルダーにコピーします。"],
  'w.destDirty': ["目标文件有未保存的改动，请先处理。","The destination has unsaved changes.","保存先に未保存の変更があります。"],
  'w.name': ["文件名不带扩展名时自动补 .md","A name without an extension gets .md.","拡張子のない名前には .md を追加します。"],
  'w.same': ["请选择不同的文件名。","Pick a different file name.","別のファイル名を選択してください。"],
  'w.encoding': ["原编码无法无损写回，请另存为 UTF-8。","Cannot save losslessly. Save a copy as UTF-8.","元の文字コードでは保存できません。UTF-8 のコピーを作成してください。"],
  'w.checkFail': ["未能核对保存结果，草稿仍保留。","Could not verify the copy. Draft retained.","保存を確認できませんでした。下書きを保持します。"],
  'w.roots': ["文库记录无法读取，未覆盖原记录。","Could not read the library list. The original was preserved.","ライブラリ一覧の読込に失敗しました。元の一覧は保持されます。"],
  'w.missing': ["原文件已移走，可将当前文稿另存为新文件。","Original missing. Save a copy to a new location.","元のファイルがありません。別名で保存してください。"],
  'w.watch': ["外部变更监听不可用，请手动刷新。","File watching unavailable. Refresh manually.","変更の監視ができません。手動で更新してください。"],
  'w.previewLimit': ["长文已暂停实时预览。点击预览时更新。","Large draft: choose Preview to refresh.","長文のため自動更新を停止中。プレビューで更新します。"],
  'w.encodingAs': ["保留原编码","Preserve encoding","文字コードを保持"],
  'w.encodeAsk': ["选择副本的编码","Copy encoding","コピーの文字コード"],
  'w.copyReplace': ["替换目标文件？","Replace destination?","保存先を置き換えますか？"],
  'w.outTitle': ["导出哪个版本？","Which version should be exported?","どの版を書き出しますか？"],
  'w.outDraft': ["导出当前草稿","Export draft","下書き"],
  'w.outDisk': ["导出已保存版","Export saved version","保存済みの版"],
  'w.skipped': ["跳过 {n} 个不可读或超限项目","{n} unavailable or oversized entries skipped","読込不可・上限超過 {n} 件を除外"],
  'w.truncated': ["目录扫描已到上限","Folder scan limit reached","読込上限に達しました"],
  'w.retry': ["重新载入","Retry","再試行"],
  'w.listen': ["位置","Position","現在位置"],
  'w.sidebar': ["文库","Library","ライブラリ"],
  'w.faves': ["收藏","Favorites","お気に入り"],
  'w.utf': ["另存副本","Save a copy","コピーを保存"],
  'w.moved': ["定位新文件","Locate file","ファイルを探す"],
  'w.live': ["实时预览","Live preview","ライブプレビュー"],
  'w.limit': ["预览已暂停，点击这里更新","Preview paused · refresh","プレビューを更新"],
  'w.heading': ["二级标题","Heading 2","見出し 2"],
  'w.quote': ["引用","Quote","引用"],
  'w.strong': ["加粗","Bold","太字"],
  'w.table': ["横向滚动表格","Scrollable table","横スクロール表"],
  'w.missingMedia': ["有 {n} 个本地媒体未嵌入，分享前请检查。","{n} media files could not be embedded. Check before sharing.","メディア {n} 件を埋め込めませんでした。共有前にご確認ください。"],
  'w.writeFailed': ["文库未保存，请重试。","Library not saved. Please retry.","保存できませんでした。もう一度お試しください。"],
  'menu.file': ['文件', 'File', 'ファイル'],
  'menu.edit': ['编辑', 'Edit', '編集'],
  'menu.view': ['视图', 'View', '表示'],
  'menu.doc': ['文档', 'Docs', 'ドキュメント'],
  'menu.theme': ['切换深浅主题', 'Toggle theme', 'テーマ切替'],
  'menu.settings': ['显示设置', 'Settings', '設定'],
  'menu.glass': ['玻璃质感(材质/底色/浓度)', 'Glass material & tint', 'ガラス素材・地色・濃度'],
  'file.openFolder': ['打开文件夹', 'Open folder', 'フォルダを開く'],
  'file.openFile': ['打开文件', 'Open file', 'ファイルを開く'],
  'file.exportHtml': ['导出 HTML', 'Export HTML', 'HTML 書き出し'],
  'file.print': ['在浏览器中打印', 'Print in browser', 'ブラウザーで印刷'],
  'file.new': ['新建文档', 'New document', '新規ドキュメント'],
  'file.saveAs': ['另存为...', 'Save as...', '名前を付けて保存...'],
  'file.rename': ['重命名...', 'Rename...', '名前を変更...'],
  'file.delete': ['删除', 'Delete', '削除'],
  'edit.undo': ['撤销', 'Undo', '元に戻す'],
  'edit.redo': ['恢复', 'Redo', 'やり直す'],
  'edit.edit': ['编辑文档', 'Edit document', '文書を編集'],
  'edit.refresh': ['从磁盘刷新', 'Reload from disk', 'ディスクから再読込'],
  'view.tree': ['文件树', 'File tree', 'ファイルツリー'],
  'view.toc': ['目录大纲', 'Outline', '目次'],
  'view.map': ['导读地图', 'Reading map', '読書マップ'],
  'view.search': ['全文搜索', 'Full-text search', '全文検索'],
  'view.find': ['文内查找', 'Find in document', '文書内検索'],
  'view.focus': ['专注模式', 'Focus mode', '集中モード'],
  'view.zen': ['无干扰模式', 'Immersive mode', '没入モード'],
  'view.hideSide': ['隐藏侧栏', 'Hide sidebar', 'サイドバーを隠す'],
  'view.compact': ['精简模式', 'Compact mode', 'コンパクトモード'],
  'doc.fav': ['收藏本文', 'Favorite this file', 'この文書をお気に入り'],
  'doc.recent': ['最近打开', 'Recent', '最近'],
  'doc.favs': ['收藏', 'Favorites', 'お気に入り'],
  'empty.title': ['还没有打开任何文档', 'No document open', 'ドキュメントを開いていません'],
  'empty.sub': ['轻量本地 Markdown 阅读器', 'A lightweight local Markdown reader', '軽量ローカル Markdown リーダー'],
  'empty.openFolder': ['打开文件夹', 'Open folder', 'フォルダを開く'],
  'empty.openFile': ['打开文件', 'Open file', 'ファイルを開く'],
  'empty.hint': ['也可以把 .md 文件拖进窗口。', 'You can also drop a .md file into the window.', '.md ファイルをドロップしても開けます。'],
  'side.emptyHtml': ['还没有打开文件夹。|点上方「文件夹」,或把 .md 文件拖进窗口。', 'No folder open.|Use “File → Open folder”, or drop a .md file here.', 'フォルダが未選択です。|「ファイル → フォルダを開く」か .md をドロップ。'],
  'side.recent': ['最近打开', 'Recent', '最近'],
  'find.placeholder': ['在本文中查找', 'Find in document', '文書内を検索'],
  'find.prev': ['上一个 (Shift+Enter)', 'Previous (Shift+Enter)', '前へ (Shift+Enter)'],
  'find.next': ['下一个 (Enter)', 'Next (Enter)', '次へ (Enter)'],
  'find.close': ['关闭 (Esc)', 'Close (Esc)', '閉じる (Esc)'],
  'find.case': ['区分大小写', 'Match case', '大文字小文字を区別'],
  'find.regex': ['正则表达式', 'Regular expression', '正規表現'],
  'find.word': ['全字匹配', 'Whole word', '単語単位'],
  'find.badRegex': ['正则表达式无效', 'Invalid regular expression', '正規表現が不正です'],
  'settings.title': ['设置', 'Settings', '設定'],
  'glass.title': ['玻璃质感', 'Glass', 'ガラス'],
  'nav.read': ['阅读', 'Reading', '閲覧'],
  'nav.enhance': ['阅读增强', 'Reading aids', '閲覧支援'],
  'nav.theme': ['主题外观', 'Appearance', '外観'],
  'nav.glass': ['玻璃', 'Glass', 'ガラス'],
  'nav.file': ['文件与导出', 'Files & export', 'ファイルと書き出し'],
  'nav.keys': ['快捷键', 'Shortcuts', 'ショートカット'],
  'nav.about': ['关于', 'About', 'このアプリについて'],
  's.read.preset': ['字号预设', 'Type scale', '文字サイズ'],
  's.read.font': ['正文字体', 'Body font', '本文フォント'],
  's.read.lineH': ['行高', 'Line height', '行間'],
  's.read.toolbar': ['工具栏', 'Toolbar', 'ツールバー'],
  's.read.side': ['侧栏宽度', 'Sidebar width', 'サイドバー幅'],
  's.enh.typewriter': ['打字机模式', 'Typewriter mode', 'タイプライターモード'],
  's.enh.focus': ['专注模式', 'Focus mode', '集中モード'],
  's.enh.zen': ['无干扰模式', 'Immersive mode', '没入モード'],
  's.enh.codeLn': ['代码块行号', 'Code line numbers', 'コード行番号'],
  's.theme.codeStyle': ['行内代码样式', 'Inline code style', 'インラインコードの表示'],
  's.theme.csWash': ['荧光笔', 'Highlighter', 'マーカー'],
  's.theme.csUnderline': ['下划线', 'Underline', '下線'],
  's.theme.csBare': ['无痕', 'Plain', '装飾なし'],
  's.theme.csPlate': ['薄底', 'Faint base', '薄い下地'],
  's.theme.pageStyle': ['工作区', 'Workspace', 'ワークスペース'],
  's.theme.studio': ['排版', 'Studio', '誌面'],
  's.theme.classic': ['经典', 'Classic', 'クラシック'],
  's.theme.theme': ['主题', 'Theme', 'テーマ'],
  's.theme.palette': ['配色方案', 'Palette', '配色'],
  's.theme.lang': ['界面语言', 'Language', '表示言語'],
  's.glass.floor': ['可读性保底', 'Legibility floor', '可読性の下限'],
  's.glass.sys': ['系统回落', 'System fallback', 'システム連動'],
  's.file.assoc': ['MD 默认打开', 'Default .md app', '.md 既定アプリ'],
  's.file.current': ['当前默认', 'Current default', '現在の既定'],
  's.file.export': ['导出 / 打印', 'Export / Print', '書き出し / 印刷'],
  's.file.restoreTabs': ['启动时还原来开的标签页', 'Reopen previous tabs on start', '起動時に前回のタブを復元'],
  's.file.restoreTabsDesc': ['关 = 每次打开都是干净的空阅读区,之前看过的文件只在左栏「最近打开」里列出(默认);开 = 把上次那排标签原样摆回来', 'Off = every launch starts with an empty reader; previously opened files stay in the sidebar Recent list (default). On = bring back the exact tabs from last time.', 'オフ = 起動のたびに空のリーダーで開始。以前開いたファイルは左の「最近開いた項目」に残ります(既定)。オン = 前回のタブをそのまま復元。'],
  's.about.ver': ['版本', 'Version', 'バージョン'],
  's.about.design': ['设计依据', 'Design basis', '設計根拠'],
  'sys.ok': ['透明效果可用', 'Transparency available', '透明効果: 利用できます'],
  'sys.transOff': ['系统已关闭透明效果 → 已回落实色', 'Transparency disabled by system → solid', 'OS の透明効果が無効 → 単色'],
  'sys.hc': ['高对比模式 → 已回落实色', 'High contrast → solid', 'ハイコントラスト → 単色'],
  'sys.reading': ['读取中...', 'Reading…', '読み込み中…'],
  'search.placeholder': ['搜索所有已注册库(≥2 字)', 'Search all registered libraries (2+ chars)', '登録済みライブラリを検索(2 文字以上)'],
  'search.hits': ['{n} 条命中', '{n} matches', '{n} 件'],
  'search.none': ['没有匹配', 'No matches', '一致なし'],
  'search.hint': ['输入关键词开始搜索', 'Type a keyword to search', 'キーワードを入力'],
  'toast.exported': ['已导出:{p}', 'Exported: {p}', '書き出しました: {p}'],
  'toast.exportFail': ['导出失败:{e}', 'Export failed: {e}', '書き出しに失敗: {e}'],
  'toast.exportedInline': ['已导出自包含 HTML:{p}(内联 {n} 个媒体)', 'Exported self-contained HTML: {p} ({n} media inlined)', '自己完結 HTML を書き出しました: {p}(メディア {n} 件を埋め込み)'],
  'file.exportPdf': ['导出 PDF', 'Export PDF', 'PDF 書き出し'],
  'pdf.working': ['正在生成 PDF…(用系统 Edge 无头打印)', 'Generating PDF… (headless Edge)', 'PDF を生成中…(ヘッドレス Edge)'],
  'pdf.done': ['PDF 已生成:{p}', 'PDF created: {p}', 'PDF を作成しました: {p}'],
  'pdf.fail': ['PDF 生成失败:{e}(可用「打印 / 存 PDF」手动另存)', 'PDF failed: {e} (fall back to Print / Save as PDF)', 'PDF の生成に失敗: {e}(「印刷 / PDF 保存」も使えます)'],
  'toast.refreshed': ['已刷新', 'Reloaded', '再読込しました'],
  'toast.refreshFail': ['刷新失败:', 'Reload failed: ', '再読込に失敗: '],
  'toast.readFail': ['读取失败:', 'Read failed: ', '読み込みに失敗: '],
  'toast.readDirFail': ['读取目录失败:', 'Reading the folder failed: ', 'フォルダの読み込みに失敗: '],
  'toast.tooBigHint': [' —— 可改用系统默认程序打开', ' — open it with your default app instead', ' — 既定のアプリで開いてください'],
  'err.tailDenied': ['(拒绝访问)', ' (access denied)', '(アクセスが拒否されました)'],
  'err.tailNoFile': ['(系统找不到指定的文件)', ' (the system cannot find the file)', '(指定されたファイルが見つかりません)'],
  'err.tailNoPath': ['(系统找不到指定的路径)', ' (the system cannot find the path)', '(指定されたパスが見つかりません)'],
  'err.tailBusy': ['(文件正被其它程序占用)', ' (the file is in use by another process)', '(他のプロセスが使用中です)'],
  'err.tailBadName': ['(文件名不合法)', ' (invalid file name)', '(ファイル名が不正です)'],
  'err.tooBig': ['文件过大(超过 8MB)', 'File too large (over 8 MB)', 'ファイルが大きすぎます(8MB 超)'],
  'err.onlyExt': ['仅支持 Markdown / 文本文件', 'Only Markdown / text files are supported', 'Markdown / テキストファイルのみ対応'],
  'err.notFile': ['不是文件', 'Not a file', 'ファイルではありません'],
  'err.noBrowser': ['找不到 Chromium 内核浏览器(Edge / Chrome / Brave / Vivaldi),无法直出 PDF(可改用「打印 / 存 PDF」)', 'No Chromium-based browser found (Edge / Chrome / Brave / Vivaldi) — cannot export a PDF directly (use Print / Save as PDF instead)', 'Chromium 系ブラウザ(Edge / Chrome / Brave / Vivaldi)が見つからないため PDF を直接書き出せません(「印刷 / PDF 保存」をご利用ください)'],
  'err.tailExitCode': ['(浏览器退出码', ' (browser exit code', '(ブラウザ終了コード'],
  'err.tailUsePrint': [';可改用「打印 / 存 PDF」手动另存', '; use Print / Save as PDF instead', ';「印刷 / PDF 保存」をご利用ください'],
  'toast.replaced': ['已替换 {n} 处', 'Replaced {n} matches', '{n} 件置換しました'],
  'toast.unfav': ['已取消收藏', 'Removed from favorites', 'お気に入りを解除しました'],
  'toast.fav': ['已收藏', 'Added to favorites', 'お気に入りに追加しました'],
  'toast.sideExpanded': ['窗口恢复,已展开侧栏', 'Window restored — sidebar expanded', 'ウィンドウ復帰: サイドバーを展開'],
  'toast.sideFolded': ['窗口较窄,已自动收起侧栏', 'Narrow window — sidebar auto-collapsed', 'ウィンドウが狭いためサイドバーを自動格納'],
  'toast.glassFail': ['玻璃材质应用失败:', 'Applying the glass material failed: ', 'ガラス素材の適用に失敗: '],
  'toast.noFolder': ['未选择文件夹', 'No folder selected', 'フォルダが選択されていません'],
  'toast.sysSettingsFail': ['打不开系统设置:', 'Could not open system settings: ', 'システム設定を開けません: '],
  'toast.sysSettingsOpened': ['已打开系统「默认应用」页:搜 .md → 选 TMMD', 'Opened Default apps — search ".md" then pick TMMD', '「既定のアプリ」を開きました: .md を検索して TMMD を選択'],
  'toast.iconModeHint': ['顶栏为纯图标模式:悬停看名称,可在设置→阅读→工具栏切换', 'Icon-only toolbar: hover for names; switch in Settings → Reading → Toolbar', 'アイコンのみのツールバー: ホバーで名称表示、設定→閲覧→ツールバーで切替'],
  'toast.needDesktop': ['请通过 TMMD 桌面应用打开', 'Please open this inside the TMMD desktop app', 'TMMD デスクトップアプリから開いてください'],
  'err.outOfCage': ['路径不在已登记的文件夹内', 'Path is outside the registered folders', '登録フォルダ外のパスです'],
  'err.badPath': ['路径非法', 'Invalid path', '不正なパス'],
  'err.notDir': ['不是目录: ', 'Not a folder: ', 'フォルダではありません: '],
  'err.noDir': ['目录不存在: ', 'No such folder: ', 'フォルダが存在しません: '],
  'err.onlyHtml': ['仅支持 .html / .htm 文件', 'Only .html / .htm files are supported', '.html / .htm のみ対応'],
  'err.srcMissing': ['源文件不存在: ', 'Source file not found: ', 'コピー元が存在しません: '],
  'err.mkdir': ['创建目录失败: ', 'Creating the folder failed: ', 'フォルダの作成に失敗: '],
  'err.recycle': ['移入回收站失败,', 'Moving to the Recycle Bin failed, ', 'ごみ箱への移動に失敗,'],
  'err.recycleAbort': ['移入回收站被中断', 'Moving to the Recycle Bin was interrupted', 'ごみ箱への移動が中断されました'],
  'err.recycleUnsupported': ['当前平台未实现回收站删除', 'Recycle Bin delete is not implemented on this platform', 'この環境ではごみ箱削除は未実装です'],
  'err.exportHtmlMissing': ['导出 HTML 不存在', 'The exported HTML does not exist', '書き出した HTML が存在しません'],
  'err.export': ['导出失败: ', 'Export failed: ', '書き出しに失敗: '],
  'err.open': ['打开失败: ', 'Opening failed: ', 'オープンに失敗: '],
  'err.openEmpty': ['打开失败:路径为空', 'Nothing to open: the path is empty', '開くパスが空です'],
  'err.openProto': ['打开失败:不支持的协议', 'Unsupported protocol', '未対応のプロトコルです'],
  'err.openNotFound': ['打开失败:路径不存在: ', 'Path does not exist: ', 'パスが存在しません: '],
  'err.browserSpawn': ['起无头浏览器失败: ', 'Starting the headless browser failed: ', 'ヘッドレスブラウザの起動に失敗: '],
  'err.pdfFailed': ['PDF 未生成', 'The PDF was not generated', 'PDF を生成できませんでした'],
  'err.noWindow': ['找不到主窗口', 'Main window not found', 'メインウィンドウが見つかりません'],
  'err.closeFail': ['关窗失败: ', 'Closing the window failed: ', 'ウィンドウを閉じられません: '],
  'err.winOnly': ['仅 Windows 支持', 'Windows only', 'Windows のみ対応'],
  'err.unknownProbe': ['未知探针: ', 'Unknown probe: ', '不明なプローブ: '],
  'err.backdropFail': ['读 backdrop 失败: ', 'Reading the backdrop failed: ', 'backdrop の取得に失敗: '],
  'err.manifestSha': ['更新清单里的 sha256 不合法', 'The manifest contains an invalid sha256', 'マニフェストの sha256 が不正です'],
  'err.untrusted': ['更新包来源不可信', 'Untrusted update source', '信頼できない更新元です'],
  'err.badSize': ['更新包体积异常', 'The update package size looks wrong', '更新パッケージのサイズが異常です'],
  'err.pkgMissing': ['更新包不存在: ', 'Update package not found: ', '更新パッケージが存在しません: '],
  'err.updDir': ['建更新目录失败: ', 'Creating the update folder failed: ', '更新用フォルダの作成に失敗: '],
  'err.pkgName': ['更新包名非法', 'Illegal update package name', '更新パッケージ名が不正です'],
  'err.updLock': ['更新状态锁失败', 'Update state lock failed', '更新状態のロックに失敗'],
  'err.updUnverified': ['更新包未经校验,请先下载', 'Update package not verified - download it first', '更新パッケージが未検証です - 先にダウンロードしてください'],
  'err.updBadDest': ['更新包位置非法', 'Illegal update package location', '更新パッケージの配置先が不正です'],
  'err.pkgChanged': ['更新包校验失败:内容已变', 'Update package verification failed: content changed', '更新パッケージの検証に失敗:内容が変更されています'],
  'err.moveFail': ['落位失败: ', 'Moving the package into place failed: ', '所定の位置への移動に失敗: '],
  'err.watch': ['监听文件失败: ', 'Watching the file failed: ', 'ファイル監視に失敗: '],
  'err.installScript': ['写安装脚本失败: ', 'Writing the installer hand-off script failed: ', 'インストールスクリプトの作成に失敗: '],
  'err.installSpawn': ['起安装脚本失败: ', 'Starting the installer hand-off script failed: ', 'インストールスクリプトの起動に失敗: '],
  'err.openSettings': ['打开默认应用设置失败: ', 'Opening the Default apps settings failed: ', '既定のアプリ設定を開けません: '],
  'err.readAssoc': ['读默认打开方式失败: ', 'Reading the default-app association failed: ', '既定アプリの関連付けを読めません: '],
  'err.noHwnd': ['取窗口句柄失败: ', 'Getting the window handle failed: ', 'ウィンドウハンドルの取得に失敗: '],
  'err.glassLock': ['材质记忆锁失败: ', 'The material state lock failed: ', 'ガラス設定の保存に失敗: '],
  'err.glassApply': ['玻璃应用失败: ', 'Applying the glass material failed: ', 'ガラス効果の適用に失敗: '],
  'err.tailExpected': ['期望 ', 'expected ', '期待値 '],
  'err.tailActual': ['实际 ', 'actual ', '実際値 '],
  'err.noAppHandle': ['应用句柄尚未初始化', 'The app handle is not ready', 'アプリハンドルが未初期化です'],
  'err.badRoot': ['无法解析根目录: ', 'Cannot resolve the root folder: ', 'ルートフォルダを解決できません: '],
  'err.badPathResolve': ['无法解析路径: ', 'Cannot resolve the path: ', 'パスを解決できません: '],
  'err.noParent': ['无父目录', 'No parent folder', '親フォルダがありません'],
  'err.read': ['读文件失败', 'Reading the file failed', 'ファイルの読み込みに失敗'],
  'err.write': ['写入失败', 'Writing failed', '書き込みに失敗'],
  'err.writeTmp': ['写临时文件失败(可能是磁盘满或目录只读)', 'Writing the temp file failed (disk full or read-only folder)', '一時ファイルの書き込みに失敗(容量不足/読み取り専用の可能性)'],
  'err.replace': ['替换文件失败(可能被其他程序占用)', 'Replacing the file failed (maybe locked by another program)', 'ファイルの置換に失敗(他プロセスが使用中の可能性)'],
  'err.delete': ['删除失败', 'Delete failed', '削除に失敗'],
  'err.rename': ['重命名失败', 'Rename failed', '名前の変更に失敗'],
  'err.exists': ['目标已存在', 'Target already exists', '対象は既に存在します'],
  'err.download': ['下载失败', 'Download failed', 'ダウンロードに失敗'],
  'err.sha': ['校验失败(下载内容与发布清单不符,已丢弃)', 'Checksum mismatch — download discarded', 'チェックサム不一致のため破棄しました'],
  'err.manifest': ['取更新清单失败', 'Fetching the update manifest failed', '更新マニフェストの取得に失敗'],
  'toast.fsReloaded': ['磁盘上的文件已更新,已重新加载', 'File changed on disk — reloaded', 'ディスク上の変更を再読込しました'],
  'toast.fsEditing': ['磁盘文件已变更(编辑中,未覆盖你的草稿)', 'File changed on disk (editing — draft kept)', 'ディスク上で変更されました(編集中のため保持)'],
  'toast.fsStale': ['磁盘上的文件已更新(切到该标签时重读)', 'File changed on disk — reloaded when you switch to that tab', 'ディスク上の変更(タブを切り替えると再読込)'],
  'unsaved.title': ['有未保存的修改', 'Unsaved changes', '未保存の変更があります'],
  'unsaved.save': ['保存', 'Save', '保存'],
  'unsaved.discard': ['不保存', "Don't save", '保存しない'],
  'unsaved.cancel': ['取消', 'Cancel', 'キャンセル'],
  'unsaved.sub': ['关掉/切走前先处理它,或取消。', 'Deal with it before leaving, or cancel.', '閉じる前に処理するか、キャンセルしてください。'],
  'conflict.title': ['磁盘上的文件已被别处修改', 'This file changed on disk', 'ディスク上のファイルが変更されました'],
  'conflict.sub': ['覆盖会丢掉磁盘上的改动。', 'Overwriting discards the on-disk changes.', '上書きするとディスク上の変更は失われます。'],
  'conflict.overwrite': ['覆盖', 'Overwrite', '上書き'],
  'toast.saved': ['已保存', 'Saved', '保存しました'],
  'menu.new': ['新建文档', 'New document', '新規ドキュメント'],
  'menu.saveAs': ['另存为…', 'Save as…', '名前を付けて保存…'],
  'menu.rename': ['重命名…', 'Rename…', '名前を変更…'],
  'menu.delete': ['删除', 'Delete', '削除'],
  'dlg.ok': ['确定', 'OK', 'OK'],
  'dlg.newTitle': ['新建文档', 'New document', '新規ドキュメント'],
  'dlg.newSub': ['在已打开的文件夹下新建;可带子目录,如 notes/idea.md', 'Created under the open folder; subfolders allowed, e.g. notes/idea.md', '開いているフォルダ配下に作成。サブフォルダ可(例 notes/idea.md)'],
  'dlg.renameTitle': ['重命名', 'Rename', '名前を変更'],
  'dlg.renameSub': ['相对库根的路径,可连目录一起改', 'Path relative to the library root; folders allowed too', 'ライブラリルートからの相対パス(フォルダごと変更も可)'],
  'dlg.deleteTitle': ['删除这个文件?', 'Delete this file?', 'このファイルを削除しますか?'],
  'dlg.deleteSub': ['{name} 会移入系统回收站,可恢复', '{name} goes to the Recycle Bin and can be restored', '{name} はごみ箱へ移動(復元可)'],
  'toast.created': ['已新建并进入编辑', 'Created — editing', '作成しました(編集モード)'],
  'toast.createFail': ['新建失败:', 'Create failed: ', '作成に失敗: '],
  'toast.saveAs': ['已另存为 {name}', 'Saved as {name}', '{name} として保存しました'],
  'toast.saveAsDirty': ['已另存为新文件;原文档的修改仍未保存', 'Saved as a new file — the original still has unsaved changes', '別名保存しました(元の変更は未保存)'],
  'toast.saveFail': ['保存失败:', 'Save failed: ', '保存に失敗: '],
  'toast.renamed': ['已重命名', 'Renamed', '名前を変更しました'],
  'toast.renameFail': ['重命名失败:', 'Rename failed: ', '名前の変更に失敗: '],
  'toast.deleted': ['已移入回收站', 'Moved to Recycle Bin', 'ごみ箱へ移動しました'],
  'toast.deleteFail': ['删除失败:', 'Delete failed: ', '削除に失敗: '],
  'toast.needRoot': ['先打开一个文件夹', 'Open a folder first', '先にフォルダを開いてください'],
  'toast.noDoc': ['还没有打开文档', 'No document open', 'ドキュメントが開かれていません'],
  'toast.renameOutOfRoot': ['这个文件不在已登记的文件夹内,暂不支持重命名', 'Not inside a registered folder — rename unavailable', '登録フォルダ外のファイルは名前変更できません'],
  'toast.deleteOutOfRoot': ['这个文件不在已登记的文件夹内,请在资源管理器里删', 'Not inside a registered folder — delete it in Explorer', '登録フォルダ外はエクスプローラーで削除してください'],
  'upd.row': ['自动更新', 'Updates', '自動更新'],
  'upd.rowDesc': ['从官方发布取新版,在应用内下载并安装', 'Fetch, download and install inside the app', '公式リリースから取得し、アプリ内で導入します。'],
  'upd.check': ['检查更新', 'Check now', '更新を確認'],
  'upd.checking': ['检查中…', 'Checking…', '確認中…'],
  'upd.latest': ['已是最新版本', 'Up to date', '最新版です'],
  'upd.available': ['发现新版 {v}', 'Version {v} available', '新しいバージョン {v} があります'],
  'upd.badge': ['有新版本可用', 'Update available', '新しいバージョンがあります'],
  'upd.title': ['发现新版本 {v}', 'Version {v} is available', '新しいバージョン {v} があります'],
  'upd.sub': ['大小约 {size} MB。下载后先校验 SHA-256,再静默安装并重启到新版。', 'About {size} MB. It verifies SHA-256, installs silently, then restarts into the new version.', '約 {size} MB。SHA-256 検証後にサイレントインストールして再起動します。'],
  'upd.install': ['下载并安装', 'Download and install', 'ダウンロードして導入'],
  'upd.later': ['稍后', 'Later', '後で'],
  'upd.skip': ['跳过此版本', 'Skip this version', 'このバージョンをスキップ'],
  'upd.downloading': ['下载中 {p}%', 'Downloading {p}%', 'ダウンロード中 {p}%'],
  'upd.installing': ['正在安装,应用即将重启…', 'Installing — the app will restart…', 'インストール中。まもなく再起動します…'],
  'upd.byebye': ['正在退出以完成安装…', 'Closing to finish the update…', '更新のため終了します…'],
  'upd.failHdr': ['更新失败: {e}', 'Update failed: {e}', '更新に失敗: {e}'],
  'upd.fail': ['更新失败: ', 'Update failed: ', '更新に失敗: '],
  'search.hitsFiles': ['{f} 个文件 · {n} 处命中', '{n} hits in {f} files', '{f} ファイル / {n} 件'],
  'search.rows': ['{n} 处', '{n} hits', '{n} 件'],
  'toast.copyFail': ['复制失败,请手动选择', 'Copy failed', 'コピーに失敗しました'],
  'toast.watchOn': ['已开始监听外部修改', 'Watching for external changes', '外部変更を監視中'],
  'code.copy': ['复制整块代码', 'Copy code', 'コードをコピー'],
  /* ═══════════ v1.8.17 全量补齐 ═══════════
   * 上面那批是"够用就行"时留下的;下面这批是原先**散落在 HTML/JS 里写死**的文案 —— 切到 en/ja 就露中文的病根。
   * 约定:zh 列**等于页面上的原始字面量**,`ui-reader/index.html` 里的 `data-i18n*` 钩子就是按这个值自动贴的;
   * 因此改 zh 列 = 改页面初值,两边必须一字不差(含全角标点与 '–' 这类字符)。 */
  'app.title': ['TMMD · 透明 Markdown 阅读器', 'TMMD · Transparent Markdown reader', 'TMMD · 透過 Markdown リーダー'],
  'app.desc': ['透明 Markdown 阅读器,轻量本地优先', 'A transparent, local-first Markdown reader', '透過でローカル優先の Markdown リーダー'],
  // ── 窗口按钮 / 通用词
  'win.min': ['最小化', 'Minimize', '最小化'],
  'win.max': ['最大化/还原', 'Maximize / Restore', '最大化 / 復元'],
  'win.close': ['关闭', 'Close', '閉じる'],
  'win.more': ['更多', 'More', 'その他'],
  'win.moreTip': ['更多功能', 'More actions', 'その他の操作'],
  'ui.on': ['开', 'On', 'オン'],
  'ui.off': ['关', 'Off', 'オフ'],
  'ui.clear': ['清除', 'Clear', 'クリア'],
  // ── 语言名(endonym:三语下都按本族写法显示)
  'lang.zh': ['中文', '中文', '中文'],
  'lang.ja': ['日本語', '日本語', '日本語'],
  // ── 设置页:搜索栏与分类
  's.set.searchPh': ['搜索设置(中文/拼音/英文,如:字号/font/主题/theme/玻璃/glass)', 'Search settings (e.g. font, theme, glass) (2+ chars)', '設定を検索(2 文字以上。例: フォント / テーマ / ガラス)'],
  's.set.close': ['关闭设置', 'Close settings', '設定を閉じる'],
  's.set.navAria': ['设置分类', 'Settings sections', '設定の分類'],
  // ── 设置页:阅读
  's.read.fontDesc': ['中文长文建议无衬线;等宽更"工程感"', 'Sans-serif reads better for long CJK text; mono feels more "engineered"', '長文の CJK テキストにはサンセリフ推奨。等幅のほうがエンジニアらしい印象です。'],
  's.read.lineHDesc': ['正文行距倍数(1.4–2.0)', 'Body line-height multiplier (1.4–2.0)', '本文の行間倍率(1.4–2.0)'],
  's.read.toolbarDesc': ['顶栏按钮显示模式', 'How the toolbar buttons are rendered', 'ツールバーの表示モード'],
  's.read.sideDesc': ['拖拽侧栏分隔条调整(160–480px,自动记忆)', 'Drag the sidebar splitter (160–480px, remembered)', 'サイドバーの仕切りをドラッグ(160–480px、記憶されます)。'],
  's.read.dragTip': ['拖拽调整', 'Drag to adjust', 'ドラッグで調整'],
  's.read.tbIcon': ['仅图标', 'Icons only', 'アイコンのみ'],
  's.read.tbText': ['仅文字', 'Text only', 'テキストのみ'],
  's.read.bodySans': ['无衬线', 'Sans-serif', 'サンセリフ'],
  's.read.bodyMono': ['等宽', 'Monospace', '等幅'],
  's.read.presetRead': ['阅读', 'Reading', '閲覧'],
  's.read.presetCode': ['代码', 'Code', 'コード'],
  's.read.presetDemo': ['演示', 'Demo', 'デモ'],
  's.read.presetDesc': ['{p} · 标题{h}em·正文{b}px·代码{c}px', '{p} · H1 {h}em · body {b}px · code {c}px', '{p} · 見出し {h}em・本文 {b}px・コード {c}px'],
  // ── 设置页:阅读增强
  's.enh.typewriterDesc': ['编辑时让光标行稳定停在视口偏上位置(不隐藏任何内容)', 'Keeps the caret line steady above the middle while editing (hides nothing)', '編集中にカーソル行を画面やや上に固定(内容は隠しません)'],
  's.enh.focusDesc': ['鼠标所在段落以外的内容淡出(不隐藏),Ctrl+Shift+F', 'Dims everything but the paragraph under the cursor (hides nothing) — Ctrl+Shift+F', 'マウスがある段落以外を淡く表示(非表示にはしません) — Ctrl+Shift+F'],
  's.enh.zenDesc': ['隐藏顶栏与侧栏,只留正文;Esc 或 F11 退出', 'Hides the toolbar and sidebar, keeping only the text; Esc or F11 to exit', 'ツールバーとサイドバーを隠して本文だけに。Esc または F11 で終了'],
  's.enh.codeLnDesc': ['在代码块左侧显示行号(悬停可复制整块)', 'Shows line numbers left of code blocks (hover to copy the block)', 'コードブロックの左に行番号を表示(ホバーでブロックをコピー)'],
  // ── 设置页:主题外观
  's.theme.dark': ['深色', 'Dark', 'ダーク'],
  's.theme.light': ['浅色', 'Light', 'ライト'],
  's.theme.themeDesc': ['深色 / 浅色切换', 'Switch between dark and light', 'ダーク / ライトの切替'],
  's.theme.codeStyleDesc': ['正文里 `这类` 代码怎么画:荧光笔只染下半截、无痕只靠等宽字形 —— 都不再压灰块;引用块跟着同一档。代码块(pre)的浓底不受这里影响。改完看左边正文即可(设置面板是右侧抽屉,不挡正文)', 'How `inline code` is drawn: the highlighter tints only the lower half, plain relies on the monospace face alone — neither paints a grey slab. Blockquotes follow the same style; fenced code blocks keep their own background. The panel is a right-hand drawer, so the text on the left shows the change live.', '本文中の `インラインコード` の描画方法: マーカーは下半分だけを塗り、装飾なしは等幅フォントのみ — どちらもグレーの下地を敷きません。引用ブロックも同じ設定に従い、コードブロック(pre)の背景は影響を受けません。設定は右側のドロワーなので、左の本文で結果を確認できます。'],
  's.theme.paletteDesc': ['跟随当前主题的可选配色', 'Palette options for the current theme', '現在のテーマで選べる配色'],
  's.theme.langDesc': ['切换界面语言', 'Switch the interface language', '表示言語を切り替えます。'],
  // ── 设置页:玻璃
  's.glass.desc': ['点工具栏「玻璃」按钮微调材质与整窗底色', 'Fine-tune material and tint from the Glass button in the toolbar', 'ツールバーの「ガラス」ボタンで素材と地色を微調整'],
  's.glass.openPanel': ['见玻璃面板', 'Open the glass panel', 'ガラスパネルを開く'],
  's.glass.floorDesc': ['文字整体透明度下限 70%;代码块/图片/卡片始终不透明(白字直压模糊底实测仅 3.95:1)', 'Text opacity never drops below 70%; code, images and cards stay opaque (white text straight on the blurred backdrop measured only 3.95:1)', 'テキストの不透明度の下限は 70%。コード・画像・カードは常に不透明(ぼかし背景に白文字を直置きすると実測 3.95:1)'],
  's.halo.title': ['文字阴影', 'Text shadow', 'テキストの影'],
  's.halo.desc': ['给文字一圈局部对比,亮背景也读得清;拖动条在玻璃面板', 'Adds local contrast around glyphs so text stays readable on bright backdrops; the slider lives in the glass panel', '文字の周囲に局所的なコントラストを付けます。明るい背景でも読めます(スライダーはガラスパネル)'],
  's.glass.sysDesc': ['关闭"透明效果"或高对比模式时自动退为实色', 'Falls back to a solid colour when transparency or high contrast is on', '透明効果オフ / ハイコントラスト時は自動で単色にフォールバック'],
  // ── 设置页:文件与导出
  's.file.assocDesc': ['跳转系统默认应用页设为 TMMD', 'Opens Default apps so you can pick TMMD', '「既定のアプリ」を開いて TMMD を選択'],
  's.file.assocSet': ['设为默认打开...', 'Set as default...', '既定に設定...'],
  's.file.currentDesc': ['系统当前 .md 默认程序', 'The current .md handler in the system', 'システム上の .md 既定アプリ'],
  's.file.exportDesc': ['导出为独立 HTML,再交给浏览器打印成 PDF', 'Exports a standalone HTML, then hands it to the browser to print as PDF', '単体 HTML を書き出し、ブラウザで PDF 印刷します。'],
  's.file.printBtn': ['在浏览器中打印', 'Print in browser', 'ブラウザーで印刷'],
  // ── 设置页:快捷键 / 关于
  's.keys.find': ['文内查找(Enter 下一个 / Shift+Enter 上一个)', 'Find in document (Enter for next, Shift+Enter for previous)', '文書内検索(Enter で次 / Shift+Enter で前)'],
  's.keys.focus': ['专注模式开关', 'Toggle focus mode', '集中モードの切替'],
  's.keys.zen': ['无干扰模式开关', 'Toggle immersive mode', '没入モードの切替'],
  's.keys.esc': ['关闭查找 / 设置 / 玻璃 / 下拉抽屉 / 退出无干扰', 'Closes find / settings / glass / drawers, and leaves immersive mode', '検索 / 設定 / ガラス / ドロワーを閉じ、没入モードを終了'],
  's.keys.closeTab': ['关闭当前标签页', 'Close the current tab', '現在のタブを閉じる'],
  's.keys.switchTab': ['轮切标签页(Shift 反向)', 'Cycle through tabs (Shift reverses)', 'タブを順に切替(Shift で逆順)'],
  's.about.verDesc': ['当前应用版本', 'The version you are running', '現在のバージョン'],
  's.about.designDesc': ['竞品调研 · 24 条视觉检查表', 'Competitor study · a 24-point visual checklist', '競合調査 · 24 項目のビジュアルチェック'],
  // ── 玻璃面板
  'glass.material': ['材质', 'Material', '素材'],
  'glass.effect': ['玻璃效果', 'Glass effect', 'ガラス効果'],
  'glass.mat.plain': ['直透(不模糊)', 'Clear (no blur)', 'クリア(ぼかしなし)'],
  'glass.mat.acrylic': ['磨砂(Acrylic)', 'Frosted (Acrylic)', 'つや消し(Acrylic)'],
  'glass.mat.mica': ['壁纸色(Mica)', 'Wallpaper tint (Mica)', '壁紙色(Mica)'],
  'glass.sysState': ['系统状态', 'System status', 'システム状態'],
  'glass.tint': ['整窗底色', 'Window tint', 'ウィンドウ地色'],
  'glass.apply': ['应用', 'Apply', '適用'],
  'glass.atmos': ['氛围', 'Ambience', '雰囲気'],
  'glass.atmosWeak': ['弱', 'Weak', '弱'],
  'glass.atmosMedium': ['中', 'Medium', '中'],
  'glass.atmosStrong': ['强', 'Strong', '強'],
  'glass.concRow': ['浓度', 'Density', '濃度'],
  'glass.closeAria': ['关闭玻璃面板', 'Close the glass panel', 'ガラスパネルを閉じる'],
  // ── 侧栏 / 目录 / 导读地图 / 标签 / 抽屉
  'side.tocTitle': ['目录', 'Outline', '目次'],
  'side.tocEmpty': ['本文没有标题大纲', 'No headings in this document', 'この文書に見出しはありません'],
  'side.mapEmpty': ['本文没有可用章节标题,无法生成地图。', 'No usable headings — cannot build a map.', '使える見出しがないためマップを作成できません。'],
  'side.mapMin': ['约 {n} 分钟', '~{n} min', '約 {n} 分'],
  'side.mapProgress': ['第 {i} / {n} 章 · 已读约 {p}%', 'Chapter {i} / {n} · ~{p}% read', '第 {i} / {n} 章 · 約 {p}% 読了'],
  'side.countItems': ['{n} 项', '{n} items', '{n} 件'],
  'side.recentEmpty': ['暂无打开记录', 'No recently opened files', '最近開いた記録はありません'],
  'drawer.empty': ['暂无', 'Nothing yet', 'まだありません'],
  'side.resizeH': ['拖拽调整上下高度', 'Drag to resize the height', 'ドラッグで高さを調整'],
  'side.resizeW': ['拖拽调整侧栏宽度', 'Drag to resize the sidebar', 'ドラッグで幅を調整'],
  'zen.hint': ['按 F11 或 Esc 退出无干扰模式', 'Press F11 or Esc to leave immersive mode', 'F11 または Esc で没入モードを終了'],
  'zen.hintShort': ['F11 / Esc 退出无干扰', 'F11 / Esc to leave immersive mode', 'F11 / Esc で没入モードを終了'],
  'tab.close': ['关闭标签页', 'Close tab', 'タブを閉じる'],
  'tab.closeAria': ['关闭 {name}', 'Close {name}', '{name} を閉じる'],
  // ── 编辑态
  'edit.enterTip': ['编辑当前文档', 'Edit this document', 'この文書を編集'],
  'edit.save': ['保存修改', 'Save changes', '変更を保存'],
  'edit.saveTip': ['保存修改到原文件', 'Save changes to the original file', '元のファイルに保存'],
  'edit.findPh': ['查找', 'Find', '検索'],
  'edit.replacePh': ['替换为', 'Replace with', '置換後の文字列'],
  'edit.prev': ['上一个', 'Previous', '前へ'],
  'edit.next': ['下一个', 'Next', '次へ'],
  'edit.replaceOne': ['替换', 'Replace', '置換'],
  'edit.replaceAll': ['全部替换', 'Replace all', 'すべて置換'],
  'edit.diskChanged': ['磁盘已更新', 'Changed on disk', 'ディスク上で変更'],
  // ── 右键菜单 / 收藏 / 侧栏开关
  'ctx.open': ['打开', 'Open', '開く'],
  'ctx.delete': ['删除(进回收站)', 'Delete (Recycle Bin)', '削除(ごみ箱へ)'],
  'ctx.newDoc': ['新建文档...', 'New document...', '新規ドキュメント...'],
  'ctx.unfav': ['取消收藏', 'Remove from favorites', 'お気に入りを解除'],
  'ctx.fav': ['收藏', 'Add to favorites', 'お気に入りに追加'],
  'ctx.forget': ['移除这条记录', 'Remove from history', 'この記録を削除'],
  'doc.favOn': ['已收藏', 'Favorited', 'お気に入り済み'],
  'doc.favTipOn': ['取消收藏本文', 'Remove from favorites', 'お気に入りを解除'],
  'side.show': ['显示侧栏', 'Show sidebar', 'サイドバーを表示'],
  'side.expand': ['展开侧栏', 'Expand sidebar', 'サイドバーを展開'],
  'side.fold': ['收起侧栏', 'Collapse sidebar', 'サイドバーを格納'],
  'img.fail': ['图片加载失败: ', 'Image failed to load: ', '画像の読み込みに失敗: '],
  'assoc.self': ['TMMD(就是本应用)', 'TMMD (this app)', 'TMMD(このアプリ)'],
  'assoc.unknown': ['未知', 'Unknown', '不明'],
  'assoc.unreadable': ['读不到', 'Unreadable', '読み取れません'],
  'new.defaultName': ['未命名.md', 'untitled.md', '無題.md'],
  /* ═══════════ Stitch v2.0 外观重构与定位文件夹补齐 ═══════════ */
  'settings.studioTitle': ['外观与设置', 'Appearance & Settings', '外観と設定'],
  'nav.glassAppear': ['玻璃与外观', 'Glass & Look', 'ガラスと外観'],
  's.glass.atmosDesc': ['快速切换三档通透程度，或拖动下方浓度滑块微调', 'Pick a translucency preset or fine-tune with the density slider below', '3 段階の透過プリセット、または下の濃度スライダーで微調整'],
  's.halo.inlineDesc': ['为透明背景上的文字增加柔和局部对比，亮壁纸也清晰可读', 'Adds subtle local contrast behind text so it stays crisp over bright wallpapers', '透過背景の文字に柔らかなコントラストを付け、明るい壁紙でもくっきり読めます'],
  's.glass.tintDesc': ['选色后实时生效并自动保存', 'Updates live and saves automatically when you pick a color', '選択すると即座に反映され、自動保存されます'],
  'glass.resetTint': ['默认', 'Reset', '初期値'],
  'pal.obsidian': ['纯黑亚克力', 'Obsidian Acrylic', '黒アクリル'],
  'pal.charcoal': ['烟熏灰', 'Smoked Slate', 'スモーク'],
  'pal.gruvbox': ['Gruvbox', 'Gruvbox', 'Gruvbox'],
  'pal.neutral': ['纯净白纸', 'Neutral Frost', '純白紙'],
  'pal.paper': ['暖纸浅', 'Warm Paper', 'ウォーム紙'],
  'side.tabFiles': ['文件', 'Files', 'ファイル'],
  'side.tabToc': ['大纲', 'Outline', '目次'],
  'side.tabMap': ['导读', 'Map', 'マップ'],
  'side.tabSearch': ['搜索', 'Search', '検索'],
  'side.foldToRail': ['收起侧栏到贴边细轨', 'Collapse to edge rail', '左端レールに収納'],
  'rail.aria': ['快捷工具轨', 'Edge tool rail', 'ツールレール'],
  'dock.aria': ['悬浮工具岛', 'Floating dock', 'フローティングドック'],
  'dock.pinTip': ['切换悬浮岛常显 / 自动隐身', 'Toggle dock pinned / auto-hide', 'ドックの固定 / 自動非表示を切替'],
  'dock.pinned': ['常显', 'Pinned', '常時表示'],
  'dock.autoHide': ['自动隐身', 'Auto-hide', '自動非表示'],
  's.read.dockPin': ['底部悬浮岛', 'Bottom floating dock', '下部フローティングドック'],
  's.read.dockPinDesc': ['固定常显，或阅读时自动隐身、鼠标滑到底缘浮起', 'Keep always visible, or auto-hide while reading and reveal at bottom edge', '常時表示にするか、閲覧中は隠して下端ホバーで表示します'],
  'docpill.tip': ['文件位置与信息', 'File location & info', 'ファイルの場所と情報'],
  'file.revealFolder': ['打开所在文件夹', 'Reveal in Folder', 'フォルダを開く'],
  'file.copyPath': ['复制文件路径', 'Copy File Path', 'パスをコピー'],
  'file.loadParent': ['载入所在目录到侧栏', 'Load Folder in Sidebar', '親フォルダをサイドバーに読込'],
  'docbar.reveal': ['打开所在文件夹', 'Reveal Folder', 'フォルダを開く'],
  'docbar.revealTip': ['在资源管理器中定位当前文件', 'Reveal current file in Explorer', 'エクスプローラーで現在のファイルを表示'],
  'docbar.copy': ['复制路径', 'Copy Path', 'パスをコピー'],
  'docbar.loadDir': ['载入目录', 'Load Folder', 'フォルダ読込'],
  'docbar.folderShort': ['定位', 'Folder', '場所'],
  'status.ready': ['就绪', 'Ready', '準備完了'],
  'status.words': ['{n} 字', '{n} words', '{n} 文字'],
  'status.readMin': ['约 {n} 分钟阅读', '~{n} min read', '約 {n} 分'],
  's.keys.reveal': ['在资源管理器中定位当前文档所在文件夹', 'Reveal the current file in Explorer', 'エクスプローラーで現在のファイルを表示'],
  's.keys.open': ['打开文件 / 打开文件夹', 'Open file / Open folder', 'ファイルを開く / フォルダを開く'],
  'toast.revealFail': ['定位文件夹失败:', 'Could not reveal folder: ', 'フォルダを開けませんでした: '],
  'toast.pathCopied': ['已复制文件路径', 'File path copied', 'ファイルパスをコピーしました'],
  'toast.dirLoaded': ['已载入目录：{name}', 'Loaded folder: {name}', 'フォルダを読み込みました: {name}'],
  'edfind.repPh': ['替换为…', 'Replace with…', '置換後…'],
  'glass.matSolid': ['纯黑实色', 'Solid Black', 'ソリッド黒'],
  'glass.matSolidSub': ['完全不透明 · 极致专注', 'Fully opaque · Zero bleed', '完全不透明・集中'],
  'glass.matFrost': ['黑晶磨砂', 'Frosted Acrylic', '黒フロスト'],
  'glass.matFrostSub': ['通透模糊 · 浓度可调', 'Translucent blur · Tunable', '透過ブラー・濃度調整'],
  'side.cycleTip': ['切换左侧栏（展开 / 迷你悬浮 / 彻底隐藏）', 'Cycle sidebar (Expanded / Floating Rail / Hidden)', 'サイドバー切替（展開 / ミニ / 非表示）'],
  'side.foldToMini': ['收为迷你悬浮岛', 'Fold to floating rail', 'ミニ浮遊バーへ収納'],
  'side.hideCompletely': ['彻底隐藏左侧栏', 'Hide sidebar completely', 'サイドバーを完全非表示'],
};
/* v1.8.17 声明式接线:HTML 上挂钩子,取代"按位置贴"的 I18N_TARGETS
 *   data-i18n          文本(元素里带 <svg> 图标则保留图标,文本接在后面)
 *   data-i18n-html     富文本('|' 当换行,给 #sideEmpty 这种两行空态用)
 *   data-i18n-title / data-i18n-aria / data-i18n-ph   属性(值 = 字典键)
 * 新增 UI 只要在 HTML 上写钩子就自动跟着语言走 —— 旧写法漏掉整整一个玻璃面板就是这么来的。
 * 由 JS 现算的文案(文件名、计数、读数)不挂钩子,统一在 refreshDynI18n() 里重刷。 */
const I18N_ATTR = [['data-i18n-title', 'title'], ['data-i18n-aria', 'aria-label'], ['data-i18n-ph', 'placeholder']];
function currentLang() {
  const l = String(S.lang || (navigator.language || 'zh')).slice(0, 2).toLowerCase();
  return LANGS.includes(l) ? l : 'zh';
}
function t(key, vars) {
  const row = I18N[key];
  let s = row ? row[Math.max(0, LANGS.indexOf(currentLang()))] : key;
  if (vars) Object.keys(vars).forEach((k) => { s = s.split('{' + k + '}').join(String(vars[k])); });
  return s;
}
/* 设置页搜索:关键词随语言重建。每行 = 本行本地化后的标题+描述 + 语言无关的 ascii 词(data-search-ascii)
 * + 原始中文词(data-search-zh)—— 这样任何语言下都能用中文/英文搜到同一行。 */
function buildSetSearchIndex() {
  $qa('.set-section').forEach((sec) => {
    const ti = sec.querySelector('.set-section-title');
    if (ti) sec.dataset.title = ti.textContent.trim();
  });
  $qa('#settingsPanel .set-row').forEach((row) => {
    const ti = row.querySelector('.set-row-title');
    const de = row.querySelector('.set-row-desc');
    row.dataset.search = [ti ? ti.textContent : '', de ? de.textContent : '',
      row.dataset.searchAscii || '', row.dataset.searchZh || ''].join(' ').replace(/\s+/g, ' ').trim();
  });
}
function applyI18n() {
  const lang = currentLang();
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  if (!S.cur) document.title = t('app.title');   // 有文档时标题是"文件名 · TMMD",别抢
  const meta = $q('meta[name="description"]');
  if (meta) meta.setAttribute('content', t('app.desc'));
  $qa('[data-i18n]').forEach((el) => {
    const s = t(el.dataset.i18n);
    const svg = el.querySelector(':scope > svg');
    if (svg) {
      [...el.childNodes].forEach((n) => { if (n !== svg) n.remove(); });
      el.appendChild(document.createTextNode(' ' + s));
    } else el.textContent = s;
  });
  $qa('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml).split('|').join('<br/>'); });
  I18N_ATTR.forEach(([attr, prop]) => {
    $qa('[' + attr + ']').forEach((el) => {
      const v = t(el.getAttribute(attr));
      if (prop === 'aria-label') el.setAttribute('aria-label', v); else el.setAttribute(prop, v);
    });
  });
  buildSetSearchIndex();
  const LANG_BTN = { zh: 'langZh', en: 'langEn', ja: 'langJa' };
  LANGS.forEach((l) => $id(LANG_BTN[l])?.classList.toggle('active', lang === l));
  refreshDynI18n();   // 声明式覆盖不到的(JS 现算文案)在最后统一重刷,顺序不能反
}
/* 语言切换时重刷"由 JS 写文案"的地方:灯标、标签、抽屉、侧栏、编辑态按钮、设置读数 */
function refreshDynI18n() {
  syncEditBtn();
  renderTabs();
  renderRecent();
  renderDocDrawer();
  renderSide();
  renderPaletteSwatches();
  renderDocBar();
  renderStatusBar();
  applySideMode(S.sideMode);
  refreshFavDocBtn();
  const fp = $id('valFontPreset');
  if (fp) {
    const pk = { read: 's.read.presetRead', code: 's.read.presetCode', demo: 's.read.presetDemo' }[S.fontPreset] || 's.read.presetRead';
    fp.textContent = t('s.read.presetDesc', { p: t(pk), h: S.h1Size.toFixed(2), b: S.bodySize, c: S.codeSize });
  }
  updateMapHighlight();
  applyTypography();
  if (updLast) setUpdateStatus(t(updLast.key, updLast.vars));
  refreshFileAssoc();
}
function setLang(l) {
  if (!LANGS.includes(l)) return;
  S.lang = l; LS.set('sr_lang', l);
  applyI18n();
  renderSide();
  applySystemEffects();
  pushLangToShell(l);
}
/* v1.8.17:原生壳(托盘菜单 / 选文件夹对话框标题 / 默认文件名)读不到 localStorage,由前端把当前语言推给它 */
function pushLangToShell(l) {
  if (!invoke) return;
  // v1.9.3:invoke 返回 Promise,ACL 拒权(allow-set-lang 未登记)是**异步拒绝**,
  // try/catch 抓不到 → 切语言时托盘/对话框文案静默不同步,控制台只留一条 unhandled rejection。
  // 这里显式 catch,并把失败降级成控制台一行英文告警(不打扰用户)。
  try {
    const r = invoke('set_lang', { lang: l });
    if (r && typeof r.catch === 'function') r.catch((e) => console.warn('[tmmd] set_lang rejected:', e));
  } catch (e) { console.warn('[tmmd] set_lang failed:', e); }
}

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------------- 脚注(独立于 marked,零依赖) ----------------
 * v1.9.3 重写。旧实现的四个可复现缺陷(2026-11-09 实测):
 *   1) 同一 [^1] 引用两次 → 两个 .fn-ref 的 id 都是 fnref-1,回链只能指向第一个;
 *   2) 定义里的 **bold** / [链接] 被 escHtml 全转义成字面量;
 *   3) 定义后空行 + 缩进的续行被丢掉;
 *   4) 块引用里的定义(> [^q]: …)完全不生成。
 * 新实现:先收集定义(带缩进续行,跳过代码块),再替换引用;每个引用实例分配唯一 id;
 * 定义正文走 marked.parse(不再是 escHtml);只有被引用到的定义才输出 <li>。 */
function collectFootnoteDefs(lines) {
  const defs = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fm = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (fm) {
      if (!fence) fence = { ch: fm[1][0], len: fm[1].length };
      else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
      continue;
    }
    if (fence) continue;
    const m = /^[ \t]{0,3}((?:>[ \t]?)*)\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    const quote = m[1] || '';
    const parts = [m[3]];
    const contRe = new RegExp('^[ \\t]{0,3}' + (quote ? '>' + '[ \\t]?' : '') + '[ \\t]{2,}\\S');
    const anyRe = new RegExp('^[ \\t]{0,3}' + (quote ? '>' + '[ \\t]?' : '') + '(.*)$');
    let j = i + 1;
    while (j < lines.length) {
      const nx = lines[j];
      // 空行只有在下一条**非空**行确实是缩进续行时才允许跨过(否则会把后面的段落整段吞进定义)
      if (nx.trim() === '') {
        let k = j + 1;
        while (k < lines.length && lines[k].trim() === '') k++;
        if (k < lines.length && contRe.test(lines[k])) { j++; continue; }
        break;
      }
      if (!contRe.test(nx)) break;
      const qn = anyRe.exec(nx);
      if (!qn) break;
      parts.push(qn[1].trim());
      j++;
    }
    defs.push({ id: m[2], text: parts.join('\n\n') });
    i = j - 1;
  }
  return defs;
}
function preprocessFootnotes(src) {
  const lines = String(src).split(/\r?\n/);
  const defs = collectFootnoteDefs(lines);
  if (!defs.length) return src;
  const body = [];
  {
    // 去掉定义行(含其续行),保留其余正文
    const drop = new Set();
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const fm = /^[ \t]*(`{3,}|~{3,})/.exec(line);
      if (fm) {
        if (!fence) fence = { ch: fm[1][0], len: fm[1].length };
        else if (fm[1][0] === fence.ch && fm[1].length >= fence.len) fence = null;
        continue;
      }
      if (fence) continue;
      if (/^[ \t]{0,3}(?:>[ \t]?)*\[\^([^\]\s]+)\]:/.test(line)) {
        drop.add(i);
        let j = i + 1;
        while (j < lines.length) {
          if (lines[j].trim() === '') {
            let k = j + 1;
            while (k < lines.length && lines[k].trim() === '') k++;
            if (k < lines.length && /^[ \t]{2,}\S|^[ \t]{0,3}>[ \t]?[ \t]{2,}\S/.test(lines[k])) { j++; continue; }
            break;
          }
          if (!/^[ \t]{2,}\S|^[ \t]{0,3}>[ \t]?[ \t]{2,}\S/.test(lines[j])) break;
          drop.add(j);
          j++;
        }
        i = j - 1;
      }
    }
    for (let i = 0; i < lines.length; i++) if (!drop.has(i)) body.push(lines[i]);
  }
  const num = new Map(defs.map((d, i) => [d.id, i + 1]));
  const used = new Map();      // defId → 出现的次数(用来生成唯一 id)
  const refIds = new Map();    // defId → [回链目标 id,…]
  const text = body.join('\n');
  const mask = protectedRanges(text);
  const out = [];
  let i = 0, last = 0;
  while (i < text.length) {
    if (mask[i] || text[i] !== '[' || (i > 0 && text[i - 1] === '\\')) { i++; continue; }
    const m = /^\[\^([^\]\s]+)\]/.exec(text.slice(i, i + 80));
    if (!m || !num.has(m[1])) { i++; continue; }
    const n = num.get(m[1]);
    const k = (used.get(m[1]) || 0) + 1;
    used.set(m[1], k);
    const rid = k === 1 ? `fnref-${n}` : `fnref-${n}-${k}`;
    const list = refIds.get(m[1]) || [];
    list.push(rid);
    refIds.set(m[1], list);
    out.push(text.slice(last, i), `<sup class="fn-ref" id="${rid}"><a href="#fn-${n}">${n}</a></sup>`);
    last = i + m[0].length;
    i = last;
  }
  out.push(text.slice(last));
  const items = defs.map((d, i) => {
    const n = i + 1;
    const refsArr = refIds.get(d.id);
    if (!refsArr || !refsArr.length) return '';      // 未被引用 → 不输出死回链
    const backs = refsArr.map((rid, k) => `<a class="fn-back" href="#${rid}">\u21a9${k ? k + 1 : ''}</a>`).join(' ');
    const inner = marked.parse(d.text).replace(/<\/?p>/g, '').trim();
    return `<li id="fn-${n}">${inner} ${backs}</li>`;
  }).join('');
  if (!items) return out.join('');
  return `${out.join('')}\n\n<section class="footnotes" data-footnotes="1"><ol>${items}</ol></section>\n`;
}

/* ---------------- 代码块:复制按钮 + 行号 ---------------- */
/* v1.9.3:不再把行号写进 DOM 文本 —— 旧实现 <span class="ln">1</span> 让
 * `pre code.textContent` 变成 "1alpha\n2beta\n3",屏幕阅读器逐行念数字、浏览器原生 Ctrl+F
 * 会命中行号、整页复制与打印都带行号。现在由 CSS 计数器 .code-line::before 画,文本层干净。 */
function addCodeLineNumbers(code) {
  const html = code.innerHTML.replace(/\n$/, '');   // v1.9.3:hljs 输出以 \n 结尾,不裁掉会多出一行空行号
  if (!html.includes('\n')) return;
  let open = [];
  const out = [];
  html.split('\n').forEach((line) => {
    const prefix = open.map((c) => `<span class="${c}">`).join('');
    const opens = [...line.matchAll(/<span[^>]*>/g)].map((m) => {
      const cm = /class="([^"]*)"/.exec(m[0]);
      return cm ? cm[1] : '';
    });
    const closes = (line.match(/<\/span>/g) || []).length;
    const stack = open.concat(opens);
    for (let k = 0; k < closes; k++) stack.pop();
    const suffix = stack.length ? '</span>'.repeat(stack.length) : '';
    out.push(`<span class="code-line">${prefix}${line}${suffix}</span>`);
    open = stack;
  });
  code.innerHTML = out.join('\n');
}
function enhanceCodeBlocks(root) {
  $qa('pre', root).forEach((pre) => {
    if (pre.parentElement && pre.parentElement.classList.contains('code-wrap')) return;
    const code = pre.querySelector('code');
    if (!code) return;
    const raw = code.innerText;             // 复制用原文,先取(加行号会污染 innerText)
    if (S.codeLn !== false) addCodeLineNumbers(code);
    const wrap = document.createElement('div');
    wrap.className = 'code-wrap';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.title = t('code.copy');
    btn.innerHTML = '<svg class="ic sm"><use href="#i-copy"/></svg>';
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(raw);
        btn.classList.add('done');
        btn.innerHTML = '<svg class="ic sm"><use href="#i-check"/></svg>';
        setTimeout(() => { btn.classList.remove('done'); btn.innerHTML = '<svg class="ic sm"><use href="#i-copy"/></svg>'; }, 1400);
      } catch { toast(t('toast.copyFail')); }
    });
    wrap.appendChild(btn);
  });
}

/* ---------------- 文内查找(Ctrl+F) ----------------
 * v1.9.3:旧实现只在**单个文本节点**里找,于是 `**nee**dle`(命中跨 <strong>)这类
 * "看得见、搜不到"的情况恒为 0 命中(2026-11-09 实测 hits:0)。
 * 现在按"块"把块内所有文本节点拼成一条再搜,命中区间再映射回各节点切片。
 * 同时补上大小写 / 正则 / 全字三个开关(旧版只有一个裸输入框)。 */
const FIND_BLOCK_SEL = 'p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,dd,dt,figcaption,summary,.footnotes li';
function findBlocks(body) {
  const groups = new Map();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const p = n.parentElement;
      if (!p || p.closest('pre, code, script, style, .footnotes a.fn-back')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  while (walker.nextNode()) {
    const n = walker.currentNode;
    const blk = n.parentElement.closest(FIND_BLOCK_SEL) || body;
    if (!groups.has(blk)) groups.set(blk, []);
    groups.get(blk).push(n);
  }
  return groups;
}
function findRanges(text, q) {
  const ranges = [];
  if (S.find.re) {
    let re;
    try { re = new RegExp(q, S.find.cs ? 'g' : 'gi'); } catch { return null; }
    let m;
    while ((m = re.exec(text))) {
      if (m[0] === '') { re.lastIndex++; continue; }
      ranges.push([m.index, m.index + m[0].length]);
      if (ranges.length > 5000) break;
    }
    return ranges;
  }
  const hay = S.find.cs ? text : text.toLowerCase();
  const needle = S.find.cs ? q : q.toLowerCase();
  let from = 0, idx;
  while ((idx = hay.indexOf(needle, from)) !== -1) {
    if (!S.find.ww || isWordBoundary(text, idx, idx + q.length)) ranges.push([idx, idx + q.length]);
    from = idx + q.length || idx + 1;
    if (ranges.length > 5000) break;
  }
  return ranges;
}
function isWordBoundary(text, a, b) {
  const W = (c) => c !== undefined && /[A-Za-z0-9_]/.test(c);
  return !W(text[a - 1]) && !W(text[b]);
}
function isFindOpen() { const f = $id('findBar'); return !!(f && !f.hidden); }
function openFind() {
  const f = $id('findBar'); if (!f) return;
  f.hidden = false;
  const inp = $id('findInput');
  if (inp) { inp.placeholder = t('find.placeholder'); inp.focus(); inp.select(); }
  if (inp && inp.value.trim()) runFind(inp.value);
}
function closeFind() {
  const f = $id('findBar'); if (f) f.hidden = true;
  const rd = $id('readerInner');
  const back = S.find.scrollTop;
  clearFindMarks();
  S.find.hits = []; S.find.idx = -1; S.find.q = '';
  // v1.9.3:关查找条要把阅读位置还原 —— 旧版直接丢掉,用户按 Esc 后停在最后一条命中处(2026-08-xx 起的既存问题)
  if (rd && typeof back === 'number') rd.scrollTop = back;
  S.find.scrollTop = undefined;
  const c = $id('findCount'); if (c) c.textContent = '0/0';
}
function clearFindMarks() {
  const body = $q('.markdown-body'); if (!body) return;
  $qa('mark.srh-hit', body).forEach((mk) => {
    const parent = mk.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mk.textContent), mk);
    parent.normalize();
  });
}
function runFind(q) {
  clearFindMarks();
  S.find.hits = []; S.find.idx = -1; S.find.q = q || '';
  if (S.find.scrollTop === undefined) S.find.scrollTop = $id('readerInner') ? $id('readerInner').scrollTop : 0;
  const body = $q('#readerInner .markdown-body');
  const count = $id('findCount');
  if (!body || !q || q.trim() === '') { if (count) count.textContent = '0/0'; return; }
  const marks = [];
  for (const nodes of findBlocks(body).values()) {
    const texts = nodes.map((n) => n.nodeValue);
    const joined = texts.join('');
    const ranges = findRanges(joined, q);
    if (ranges === null) { if (count) count.textContent = '0/0'; toast(t('find.badRegex')); return; }
    if (!ranges.length) continue;
    const groups = ranges.map(() => []);
    let off = 0;
    nodes.forEach((node, k) => {
      const len = texts[k].length;
      const local = [];
      for (const [index, [s, e]] of ranges.entries()) {
        const a = Math.max(s, off) - off;
        const b = Math.min(e, off + len) - off;
        if (b > a) local.push([a, b, index]);
      }
      off += len;
      if (!local.length) return;
      const frag = document.createDocumentFragment();
      let cur = 0;
      for (const [a, b, index] of local) {
        if (a > cur) frag.appendChild(document.createTextNode(texts[k].slice(cur, a)));
        const mk = document.createElement('mark');
        mk.className = 'srh-hit';
        mk.textContent = texts[k].slice(a, b);
        frag.appendChild(mk);
        groups[index].push(mk);
        cur = b;
      }
      if (cur < texts[k].length) frag.appendChild(document.createTextNode(texts[k].slice(cur)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
    marks.push(...groups.filter(group => group.length));
  }
  S.find.hits = marks;
  if (marks.length) gotoFind(0);
  else if (count) count.textContent = '0/0';
}
function gotoFind(i) {
  const hits = S.find.hits;
  const count = $id('findCount');
  if (!hits.length) { if (count) count.textContent = '0/0'; return; }
  const n = ((i % hits.length) + hits.length) % hits.length;
  hits.forEach((group, k) => group.forEach(mk => mk.classList.toggle('now', k === n)));
  S.find.idx = n;
  if (count) count.textContent = (n + 1) + '/' + hits.length;
  hits[n][0].scrollIntoView({ block: 'center', behavior: scrollBehavior() });
}
function findStep(d) { gotoFind((S.find.idx < 0 ? 0 : S.find.idx + d)); }

/* ---------------- 库级全文搜索 ---------------- */
function renderSearch(side) {
  const box = document.createElement('div');
  box.className = 'search-box';
  const inp = document.createElement('input');
  inp.type = 'text'; inp.className = 'set-text'; inp.id = 'libSearchInput';
  inp.placeholder = t('search.placeholder'); inp.autocomplete = 'off';
  inp.value = S.search.q || '';
  box.appendChild(inp);
  side.appendChild(box);
  const meta = document.createElement('div');
  meta.className = 'search-meta'; meta.id = 'libSearchMeta';
  side.appendChild(meta);
  const list = document.createElement('div');
  list.id = 'libSearchList';
  side.appendChild(list);
  let timer = 0;
  inp.addEventListener('input', () => {
    S.search.q = inp.value;
    S.search.seq = (S.search.seq || 0) + 1;
    S.search.hits = []; S.search.skipped = 0;
    list.replaceChildren(); meta.textContent = inp.value.trim() ? t('sys.reading') : t('search.hint');
    clearTimeout(timer);
    timer = setTimeout(runLibrarySearch, 280);
  });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { clearTimeout(timer); runLibrarySearch(); }
  });
  renderSearchResults();
  setTimeout(() => { try { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } catch {} }, 30);
}
function renderSearchResults() {
  const meta = $id('libSearchMeta');
  const list = $id('libSearchList');
  if (!list) return;
  list.innerHTML = '';
  const hits = S.search.hits || [];
  // 按文件归组:后端已按相关度排好序,这里保持"首次出现的文件在前",组内按行号升序
  const groups = new Map();
  hits.forEach((h) => {
    const key = h.path || h.rel || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(h);
  });
  if (meta) {
    meta.textContent = S.search.q
      ? (hits.length ? t('search.hitsFiles', { f: groups.size, n: hits.length }) : t('search.none'))
      : t('search.hint');
    if (S.search.skipped) meta.textContent += ' · ' + t('w.skipped', { n: S.search.skipped });
  }
  groups.forEach((rows, key) => {
    rows.sort((a, b) => (a.line || 0) - (b.line || 0));
    const head = document.createElement('div');
    head.className = 'search-file';
    const name = String(key).split(/[\\/]/).pop();
    const count = document.createElement('span');
    count.className = 'sh-count';
    count.textContent = t('search.rows', { n: rows.length });
    head.appendChild(document.createTextNode(name));
    head.appendChild(count);
    list.appendChild(head);
    rows.forEach((h) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'search-hit';
      const nm = document.createElement('div');
      nm.className = 'sh-name';
      const ln = document.createElement('span');
      ln.className = 'sh-line'; ln.textContent = 'L' + (h.line || 0);
      nm.appendChild(ln);
      const p = document.createElement('div');
      p.className = 'sh-path'; p.textContent = h.rel || h.path;
      const sn = document.createElement('div');
      sn.className = 'sh-snippet'; sn.textContent = (h.text || '').trim();
      b.appendChild(nm); b.appendChild(p); b.appendChild(sn);
      b.addEventListener('click', () => jumpToHit(h));
      list.appendChild(b);
    });
  });
}
async function runLibrarySearch() {
  const q = String(S.search.q || '').trim();
  const seq = S.search.seq = (S.search.seq || 0) + 1;
  const valid = () => seq === S.search.seq && String(S.search.q || '').trim() === q;
  const meta = $id('libSearchMeta');
  if (!invoke) return;
  S.search.skipped = 0;
  if (!q) { S.search.hits = []; renderSearchResults(); return; }
  if (meta) meta.textContent = t('sys.reading');
  try {
    const result = await invoke('search_library', { query: q, limit: 200, summary: true });
    if (!valid()) return;
    S.search.hits = Array.isArray(result) ? result : (result.hits || []);
    S.search.skipped = result.skipped || 0;
  } catch (e) {
    if (!valid()) return;
    S.search.hits = []; renderSearchResults();
    if (meta) meta.textContent = String(trErr(e));
    return;
  }
  renderSearchResults();
}
async function jumpToHit(h) {
  const q = S.search.q.trim();
  if (!q || !await openExternal(h.path) || normPath(S.cur?.abs) !== normPath(h.path)) return;
  const raw = normText(S.cur.raw), lines = raw.split('\n');
  const index = Math.max(0, (h.line || 1) - 1);
  const prefix = lines.slice(0, index).join('\n');
  if (S.editing) {
    openEditFind(); $id('editFindQ').value = q;
    const pos = prefix.length + (index ? 1 : 0);
    $id('editor').setSelectionRange(Math.max(0, pos - 1), Math.max(0, pos - 1));
    editFindRun(1); return;
  }
  for (const id of ['findCase', 'findRegex', 'findWord']) $id(id)?.classList.remove('active');
  Object.assign(S.find, { cs: false, re: false, ww: false });
  $id('findInput').value = q; openFind();
  if (!S.find.hits.length) return;
  const ordinal = prefix.toLowerCase().split(q.toLowerCase()).length - 1;
  const line = lines[index]?.trim().toLowerCase();
  const byText = S.find.hits.map((g, i) => ({ i, text: g[0].closest('p,h1,h2,h3,h4,h5,h6,li,pre,td')?.textContent.trim().toLowerCase() }));
  const matches = byText.filter(v => v.text === line || (line && v.text?.includes(line)));
  const nearest = matches.sort((a, b) => Math.abs(a.i - ordinal) - Math.abs(b.i - ordinal))[0];
  gotoFind(nearest ? nearest.i : Math.min(ordinal, S.find.hits.length - 1));
}

/* ---------------- 专注 / 无干扰 ---------------- */
function setFocusMode(on) {
  S.focusMode = !!on;
  LS.set('sr_focus', S.focusMode);
  applyEnhance();
}
function setZenMode(on) {
  S.zen = !!on;
  applyEnhance(); applySideMode(S.sideMode);
  if (S.zen) toast(t('zen.hintShort'));
}
function bindFocusTracking() {
  const reader = $id('readerInner');
  if (!reader) return;
  const focus = e => {
    if (!S.focusMode) return;
    const el = e.target instanceof Element ? e.target.closest('.markdown-body > *') : null;
    $qa('.markdown-body > .focus-now').forEach((n) => { if (n !== el) n.classList.remove('focus-now'); });
    if (el && !el.classList.contains('focus-now')) el.classList.add('focus-now');
  };
  reader.addEventListener('pointerover', focus);
  reader.addEventListener('focusin', focus);
}

/* ---------------- 导出 HTML / 打印 ---------------- */
async function readAssetText(url) {
  try { const r = await fetch(url); return r.ok ? await r.text() : ''; } catch { return ''; }
}
function assetUrlToLocalPath(src) {
  const m = /^(?:https?:\/\/asset\.localhost\/|asset:\/\/localhost\/)(.*)$/i.exec(src || '');
  if (!m) return null;
  let p = m[1];
  try { p = decodeURIComponent(p); } catch { /* 原样 */ }
  if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
  return p.replace(/\//g, '\\');
}
function relativize(fromDir, abs) {
  const a = fromDir.replace(/[\\/]+$/, '').toLowerCase();
  const b = abs.toLowerCase();
  if (b.startsWith(a + '\\')) return abs.slice(fromDir.replace(/[\\/]+$/, '').length + 1).replace(/\\/g, '/');
  return null;
}
async function embeddedMathCss(hasMath) {
  if (!hasMath) return '';
  let css = await readAssetText('vendor/katex.min.css');
  const fonts = [...new Set([...css.matchAll(/url\(['"]?([^'")]+\.woff2)['"]?\)/g)].map(m => m[1]))];
  await Promise.all(fonts.map(async font => {
    try {
      const r = await fetch('vendor/' + font);
      if (!r.ok) return;
      const a = new Uint8Array(await r.arrayBuffer()); let data = '';
      for (let i = 0; i < a.length; i += 8192) data += String.fromCharCode(...a.subarray(i, i + 8192));
      css = css.replaceAll(font, 'data:font/woff2;base64,' + btoa(data));
    } catch { /* The math retains its text fallback. */ }
  }));
  return css;
}
async function buildStandaloneHtml(source) {
  const cur = source || activeTab();
  if (!cur) return null;
  const clone = document.createElement('div');
  clone.append(createArticle(source ? source.raw : textOf(cur), cur.abs).body);
  $qa('mark.srh-hit', clone).forEach((mk) => { mk.parentNode.replaceChild(document.createTextNode(mk.textContent), mk); });
  $qa('.code-copy', clone).forEach((b) => b.remove());
  // v1.9.3:导出物是静态页,懒加载图在无头打印里可能没被布局出来 → 打印/PDF 里缺图。全部转 eager。
  $qa('img[loading]', clone).forEach((im) => im.removeAttribute('loading'));
  const docDir = String(cur.abs || '').replace(/[\\/][^\\/]*$/, '');
  // 媒体:优先**内联成 data: URI**(导出物自包含,换台机器/发给别人也看得到图);
  // 单张过大或读失败就退回相对路径(宁可图丢链,也不让导出物变成几十 MB)
  let inlined = 0, missing = 0;
  for (const el of $qa('img,video,source', clone)) {
    const src = el.getAttribute('src') || '';
    const p = assetUrlToLocalPath(src);
    if (!p) continue;
    const data = await inlineLocalMedia(p);
    if (data) { el.setAttribute('src', data); inlined += 1; continue; }
    missing++;
    const rel = relativize(docDir, p);
    el.setAttribute('src', rel || 'file:///' + p.replace(/\\/g, '/'));
  }
  const css = [await readAssetText('app.css'), await embeddedMathCss(!!clone.querySelector('.katex')), await readAssetText('vendor/hljs-atom-one-dark.min.css')].join('\n');
  const fallback = 'html,body{background:#1d2021;color:#ebdbb2;font:16px/1.7 system-ui,"Microsoft YaHei UI",sans-serif;margin:0}main{max-width:34em;margin:0 auto;padding:40px 24px}pre{background:#282828;padding:12px;border-radius:6px;overflow:auto}table{border-collapse:collapse}th,td{border:1px solid #3c3836;padding:6px 12px}img{max-width:100%}';
  const theme = document.documentElement.dataset.theme === 'light' || S.theme === 'light' ? 'light' : 'dark';
  // 导出物的**页面底**:应用里 body 是"让开玻璃窗"的透明底,导到浏览器里就变成白纸 +
  // 浅色字(深色主题整页近乎看不见,截图实测只剩浅灰轮廓)。这里显式铺一层实色底。
  const pageCss = [
    'html,body{display:block!important;overflow:visible!important;height:auto!important;background:var(--page-board,#18191e)!important;color:var(--fg)}',
    'main.reader-inner{display:block;overflow:visible;min-height:0;max-height:none;padding:3em clamp(18px,5vw,70px);margin:auto}',
    'html[data-theme="light"]{--page-board:#f4f3f0}',
    'html[data-theme="light"][data-palette="paper"]{--page-board:#f6f1e6}',
    // 导出物是**静态**的(没有 JS):入场动画必须关掉。app.css 的 `@keyframes sr-doc-in{from{opacity:0}}`
    // 在打印渲染里会被重置到 from 帧 —— 于是 `.markdown-body` 整篇 opacity:0,而页面底色照画:
    // PDF 只剩几个矩形、0 字体、0 文本算子,命令却照样返回成功(2026-10-26 实测:1441 字节空页)。
    // 加这一行之后同一个 HTML 打出 108 KB / 21 字体 / 283 个文本算子。
    '.markdown-body{animation:none}',
    // v1.9.4:宽度模型已统一为「阅读区减内边距」,导出物不需要额外注入行宽变量。
    '.markdown-body > *{opacity:1}',
    ':root{--halo-k:0}',
  ].join('\n');
  // 打印 / 直出 PDF 一律"白纸深字"。深色主题的 --fg 是**浅色**(给深底配的),直接打到白纸上
  // 等于没字 —— 2026-10-26 实测:深色下导出的 PDF 是 1441 字节空页(0 字体、0 文本算子、0 可见内容),
  // 换个真内核(Playwright 的 Chromium,经 TMMD_PDF_BROWSER 缝)才看得见。
  // 必须重设**变量**而不是只写 body{color:#111}:正文用的是 var(--fg),显式声明压得过继承。
  // token 色同理 —— 浅色那组被 `:root[data-theme="light"]` 的选择器关在门外,这里按同值复刻一份。
  const TOKENS = [
    ['.hljs-comment,.hljs-quote', '#545458'],
    ['.hljs-doctag,.hljs-formula,.hljs-keyword', '#90218e'],
    ['.hljs-deletion,.hljs-name,.hljs-section,.hljs-selector-tag,.hljs-subst', '#92372f'],
    ['.hljs-literal', '#015b80'],
    ['.hljs-addition,.hljs-attribute,.hljs-meta .hljs-string,.hljs-regexp,.hljs-string', '#2f5f2f'],
    ['.hljs-attr,.hljs-number,.hljs-selector-attr,.hljs-selector-class,.hljs-selector-pseudo,.hljs-template-variable,.hljs-type,.hljs-variable', '#724e01'],
    ['.hljs-bullet,.hljs-link,.hljs-meta,.hljs-selector-id,.hljs-symbol,.hljs-title', '#2b51a3'],
    ['.hljs-built_in,.hljs-class .hljs-title,.hljs-title.class_', '#724e01'],
  ].map(([sel, color]) => sel.split(',').map((s) => ':root[data-theme] ' + s.trim()).join(',') + '{color:' + color + '}').join('\n');
  const printCss = `@media print{@page{margin:18mm}
:root[data-theme]{--fg:#111;--fg-dim:#222;--fg-faint:#333;--border:#ccc;--accent:#7a2b00;--accent2:#4a3c00;--green:#2f4a0f;--blue:#0e5263;--red:#8e0b0b;--text-halo:none;--title-halo:none;--plate-sink:transparent;background:#fff;color:#111}
:root[data-theme],:root[data-theme] body,:root[data-theme] main,:root[data-theme] .markdown-body{background:#fff!important;color:#111!important}
html,body,main.reader-inner{display:block!important;overflow:visible!important;height:auto!important;min-height:0!important;max-height:none!important;mask:none!important;-webkit-mask:none!important;padding:0!important;margin:0!important}
:root[data-theme] main.reader-inner .markdown-body{max-width:none!important;opacity:1!important}
:root[data-theme] .markdown-body *{text-shadow:none!important;animation:none!important}
:root[data-theme] pre,:root[data-theme] .hljs,:root[data-theme] code{background:#f4f4f2;color:#111}
:root[data-theme] pre,:root[data-theme] pre code,:root[data-theme] .code-line{white-space:pre-wrap!important;overflow-wrap:anywhere;overflow:visible!important}
:root[data-theme] .md-table-wrap{overflow:visible!important}
:root[data-theme] .md-table-wrap table{table-layout:fixed;width:100%!important;min-width:0!important}
:root[data-theme] td,:root[data-theme] th{overflow-wrap:anywhere;white-space:normal!important;padding:4pt}
:root[data-theme] img{max-height:210mm;object-fit:contain}
h1,h2,h3,h4{break-after:avoid} tr,img{break-inside:avoid}
${TOKENS}}`;
  const html = `<!DOCTYPE html>
<html lang="${document.documentElement.lang}" data-theme="${theme}" data-page-style="${S.pageStyle}" data-font-preset="${S.fontPreset}" data-palette="${document.documentElement.dataset.palette || 'gruvbox'}">
<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escHtml((cur.abs || '').split(/[\\/]/).pop() || 'TMMD')}</title>
<style>${css || fallback}
${pageCss}
${printCss}
</style></head>
<body><main class="reader-inner">${clone.innerHTML}</main></body></html>`;
  return { html, inlined, missing };
}
/* 单张媒体内联上限:超过就退回相对路径(6MB base64 后约 8MB,再多导出物就不好用了) */
const MEDIA_INLINE_MAX = 6 * 1024 * 1024;
function mimeOfLocal(p) {
  const e = String(p).toLowerCase().split('.').pop();
  return ({
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
    mp4: 'video/mp4', webm: 'video/webm', ogg: 'video/ogg',
  })[e] || 'application/octet-stream';
}
/* 用 asset 协议把本地文件读成字节 → data: URI。任何一步失败都返回 null(调用方退回相对路径)。 */
async function inlineLocalMedia(localPath) {
  try {
    const core = window.__TAURI__ && window.__TAURI__.core;
    if (!core || typeof core.convertFileSrc !== 'function') return null;
    const resp = await fetch(core.convertFileSrc(localPath));
    if (!resp || !resp.ok) return null;
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (!buf.length || buf.length > MEDIA_INLINE_MAX) return null;
    let bin = '';
    for (let i = 0; i < buf.length; i += 8192) {
      bin += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
    }
    return 'data:' + mimeOfLocal(localPath) + ';base64,' + btoa(bin);
  } catch { return null; }
}
async function exportCurrentHtml() {
  const cur = getTab(S.cur && S.cur.abs);
  if (!cur) { toast(t('empty.title')); return null; }
  const source = { abs: cur.abs, raw: cur.raw };
  try {
    if (dirtyTab(cur)) {
      const draft = textOf(cur);
      const r = await openDialog({ title: t('w.outTitle'), sub: fileName(source.abs) + '\n' + t('w.asDraft'),
        buttons: [{ a: 'saved', label: t('w.outDisk') }, { a: 'cancel', label: t('unsaved.cancel') },
                  { a: 'draft', label: t('w.outDraft'), primary: true }] });
      if (r.action === 'cancel') return null;
      if (r.action === 'draft') source.raw = draft;
    }
    const built = await buildStandaloneHtml(source);
    if (!built) return null;
    const out = String(source.abs).replace(/\.(md|markdown|mdx|html|htm|txt)$/i, '') + '.export.html';
    const p = await invoke('export_file', { path: out, content: built.html });
    const target = p || out;
    const summary = built.inlined ? t('toast.exportedInline', { p: target, n: built.inlined }) : t('toast.exported', { p: target });
    toast(summary + (built.missing ? ' · ' + t('w.missingMedia', { n: built.missing }) : ''));
    return target;
  } catch (e) {
    toast(t('toast.exportFail', { e: trErr(e) }));
    return null;
  }
}
/* PDF 直出:导出 HTML(含图片内联)→ 无头 Edge 打成 PDF → 打开。失败给可读原因,不弹系统框。 */
async function exportCurrentPdf() {
  const cur = getTab(S.cur && S.cur.abs);
  if (!cur) { toast(t('empty.title')); return; }
  toast(t('pdf.working'));
  const htmlPath = await exportCurrentHtml();
  if (!htmlPath) return;
  const pdfPath = String(htmlPath).replace(/\.html?$/i, '') + '.pdf';
  try {
    const p = await invoke('export_pdf', { htmlPath, pdfPath });
    toast(t('pdf.done', { p }));
    try { await invoke('open_any', { path: p }); } catch { /* 打不开就只是没自动打开,路径已给 */ }
  } catch (e) {
    toast(t('pdf.fail', { e: trErr(e) }));
  }
}
async function printCurrent() {
  const p = await exportCurrentHtml();
  if (!p) return;
  try { await invoke('open_any', { path: p }); } catch (e) { toast(String(trErr(e))); }
}

/* ---------------- 系统透明效果回落 ---------------- */
async function applySystemEffects() {
  if (!invoke) return;
  let st = null;
  try { st = await invoke('system_effects_state'); } catch { return; }
  const disable = !!st && (st.transparency_enabled === false || st.high_contrast === true);
  S.sysNoEffects = disable;
  document.body.classList.toggle('no-effects', disable);
  const txt = disable ? (st.high_contrast ? t('sys.hc') : t('sys.transOff')) : t('sys.ok');
  [$id('glassSysState'), $id('glassSysStateSet')].forEach((el) => { if (el) el.textContent = txt; });
  applyGlass(false);
  applyGlassMaterial(true);
}

/* ---------------- 外部文件变更监听 ---------------- */
let wantedWatch = '', watchQueue = Promise.resolve();
function syncWatch() {
  if (!invoke) return;
  const path = activeTab()?.abs ?? null;
  if (wantedWatch === path) return;
  wantedWatch = path;
  watchQueue = watchQueue.then(async () => {
    if (wantedWatch !== path) return;
    try { await invoke('watch_file', { path }); }
    catch { if (path && wantedWatch === path) { wantedWatch = ''; toast(t('w.watch')); } }
  });
}
async function onFsChanged(path) {
  const tab = getTab(path);
  if (!tab) return false;
  if (!current(tab)) { tab.stale = true; return false; }
  if (tab.saving || tab.mutating) { tab.recheck = true; return false; }
  clearTimeout(tab.fsTimer);
  tab.fsTimer = setTimeout(() => {
    if (current(tab) && normPath(tab.abs) === normPath(path)) refreshCurrent(true);
  }, 90);
  return true;
}

/* ---------------- v1.7 绑定 ---------------- */
function initV17() {
  applyI18n();
  applyEnhance();
  bindFocusTracking();
  initReaderFade();
  const on = (sel, ev, fn) => { const el = $id(sel); if (el) el.addEventListener(ev, fn); };
  // 视图 / 模式
  on('btnFindLib', 'click', () => setView('search'));
  on('btnFindDoc', 'click', () => openFind());
  on('btnFocus', 'click', () => setFocusMode(!S.focusMode));
  on('btnZen', 'click', () => setZenMode(!S.zen));
  on('setFocusOn', 'click', () => setFocusMode(true));
  on('setFocusOff', 'click', () => setFocusMode(false));
  on('setZenOn', 'click', () => setZenMode(true));
  on('setZenOff', 'click', () => setZenMode(false));
  on('setCodeLnOn', 'click', () => { S.codeLn = true; LS.set('sr_code_ln', true); applyEnhance(); if (S.cur) refreshCurrent(); });
  on('setCodeLnOff', 'click', () => { S.codeLn = false; LS.set('sr_code_ln', false); applyEnhance(); if (S.cur) refreshCurrent(); });
  /* 行内代码样式:纯 CSS 档位,不用重渲染(applyEnhance 换 body 类即可) */
  for (const m of ['wash', 'underline', 'bare', 'plate']) {
    on('setCodeStyle' + m[0].toUpperCase() + m.slice(1), 'click', () => { S.codeStyle = m; LS.set('sr_code_style', m); applyEnhance(); });
  }
  // 排版
  on('setBodySans', 'click', () => { S.bodyFont = 'sans'; LS.set('sr_body_font', 'sans'); applyTypography(); });
  on('setBodyMono', 'click', () => { S.bodyFont = 'mono'; LS.set('sr_body_font', 'mono'); applyTypography(); });
  on('setLineH', 'input', (e) => { S.lineH = Number(e.target.value); LS.set('sr_line_h', S.lineH); applyTypography(); });
  // 语言
  on('langZh', 'click', () => setLang('zh'));
  on('langEn', 'click', () => setLang('en'));
  on('langJa', 'click', () => setLang('ja'));
  // 导出
  on('btnExportHtml', 'click', () => { closeDrawersSafe(); exportCurrentHtml(); });
  on('btnExportPdf', 'click', () => { closeDrawersSafe(); exportCurrentPdf(); });
  on('setExportHtml', 'click', () => exportCurrentHtml());
  on('btnPrint', 'click', () => { closeDrawersSafe(); printCurrent(); });
  on('setPrintDoc', 'click', () => printCurrent());
  // 查找栏
  const fi = $id('findInput');
  if (fi) {
    fi.addEventListener('input', () => runFind(fi.value));
    fi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
    });
  }
  on('findNext', 'click', () => findStep(1));
  on('findPrev', 'click', () => findStep(-1));
  on('findClose', 'click', () => closeFind());
  // v1.9.3:大小写 / 正则 / 全字三个开关(开关变了就用当前词重跑)
  const findOpt = (id, key) => on(id, 'click', (e) => {
    S.find[key] = !S.find[key];
    e.currentTarget.classList.toggle('active', S.find[key]);
    if (fi && fi.value.trim()) runFind(fi.value);
    if (fi) fi.focus();
  });
  findOpt('findCase', 'cs');
  findOpt('findRegex', 're');
  findOpt('findWord', 'ww');
  // 全局快捷键:只在非编辑态生效(Ctrl+F/F11/F3/Esc)
  document.addEventListener('keydown', (e) => {
    if (ignoreGlobalKey(e)) return;
    const k = (e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'f' && !e.shiftKey) {
      if (S.editing) { e.preventDefault(); openEditFind(); return; }
      e.preventDefault(); openFind(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && k === 'f') { e.preventDefault(); setFocusMode(!S.focusMode); return; }
    if (k === 'f11') { e.preventDefault(); setZenMode(!S.zen); return; }
    if (k === 'f3') { e.preventDefault(); if (!isFindOpen()) openFind(); else findStep(e.shiftKey ? -1 : 1); return; }
    if (k === 'escape') {
      if (isFindOpen()) { closeFind(); return; }
      if (S.zen) { setZenMode(false); return; }
    }
  });
  // 外部变更监听(后端支持则生效)
  try {
    if (listen) listen('fs-changed', (e) => { const p = e && e.payload; if (typeof p === 'string') onFsChanged(p); });
  } catch { /* 非 Tauri 环境 */ }
  syncWatch();
  applySystemEffects();
}
function closeDrawersSafe() { try { closeDrawers(); } catch { /* 忽略 */ } }
