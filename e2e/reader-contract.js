// Run only against the isolated in-memory IPC fixture. Never drive a live app.
window.readerScenario = async (name) => {
  if (!window.mock || !window.location.href.includes('/harness.html')) throw Error('Fixture required');
  const wait = (n = 25) => new Promise(r => setTimeout(r, n));
  const tab = () => activeTab(), ed = $id('editor'), file = 'A.md', orig = mock.files[file];
  const calls = key => mock.calls.filter(c => c.n === key);
  const checks = [];
  const check = (ok, label) => { checks.push([!!ok, label]); if (!ok) throw Error(label); };
  const type = (value, inputType = 'insertText') => {
    ed.value = value;
    ed.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
  };
  const key = (el, key, ctrlKey = false, shiftKey = false) => {
    const k = new KeyboardEvent('keydown', { key, ctrlKey, shiftKey, bubbles: true, cancelable: true });
    el.dispatchEvent(k); return k.defaultPrevented;
  };
  const dialog = async action => {
    for (let i = 0; i < 50; i++) {
      const btn = document.querySelector('dialog[open] [data-a="' + action + '"]');
      if (btn) { btn.click(); await wait(10); return; }
      await wait(10);
    }
    throw Error('Missing dialog action: ' + action);
  };
  const open = async () => { if (!await openInRoot(file)) throw Error('Open failed'); };
  const draft = async () => { await open(); enterEdit(); type(orig + ' draft'); };
  const snapshot = raw => ({ raw, revision: 'r' + raw, format: { encoding: 'UTF-8', crlf: false } });
  const defer = n => { let resolve; const p = new Promise(r => { resolve = r; }); mock.intercept[n] = () => p; return resolve; };
  const countWrites = () => calls('write_text').length + calls('save_path').length;
  try {
    switch (name) {
    case 'save-as-cancel':
      await draft();
      check(key(ed,'s',true,true), 'Ctrl+Shift+S handled');
      await wait();
      check(calls('pick_save').length === 1 && countWrites() === 0, 'cancelled chooser: zero writes');
      check(mock.files[file] === orig && S.editDirty && ed.value.endsWith('draft'), 'original and draft intact');
      mock.intercept.pick_save = () => S.cur.abs;
      await saveAsDoc(); check(!countWrites(), 'same path is not save as');
      mock.intercept.pick_save = () => 'D:\\Docs\\Copy';
      check(await saveAsDoc(), 'new destination saved');
      check(mock.files[file] === orig && mock.files['Copy.md'] === ed.value && S.editDirty, 'copy only; original still dirty');
      break;
    case 'save-new-input': {
      await draft(); const v = ed.value, done = defer('write_text');
      const saving = saveEdit(); type(v + '-new'); done({ revision: 'r' + v, format: tab().format });
      check(!await saving && S.editDirty && ed.value === v + '-new' && S.cur.raw === v, 'old receipt leaves newer text dirty');
      check(S.editing && tab().editDirty && tab().draft === ed.value, 'editor+tab generations agree');
      break;
    }
    case 'exit-new-input': {
      await draft(); const v = ed.value, done = defer('write_text');
      const first = requestExit(), second = requestExit();
      check(await second === false && document.querySelectorAll('dialog[open]').length === 1, 'one exit dialog');
      await dialog('save'); type(v + '-after'); done({revision:'r' + v});
      check(!await first && !calls('allow_close').length && S.editDirty, 'exit blocked when later edits remain');
      break;
    }
    case 'refresh-cross-file': {
      await open(); const done = defer('read_text'); const refresh = refreshCurrent();
      delete mock.intercept.read_text; await openInRoot('B.md');
      done(snapshot('stale A'));
      check(!await refresh && S.cur.raw === mock.files['B.md'] && document.title.includes('B.md'), 'late A cannot replace B');
      check(!document.querySelector('#readerInner').innerText.includes('stale A'), 'reader DOM belongs to B');
      await open(); const done2 = defer('read_text'); const p = refreshCurrent(); delete mock.intercept.read_text;
      await openInRoot('B.md'); await open(); done2(snapshot('old A'));
      check(!await p && S.cur.raw === orig, 'A → B → A discards delayed response');
      const done3 = defer('read_text'); const old = refreshCurrent(); delete mock.intercept.read_text;
      mock.files[file] = 'latest'; await refreshCurrent(); done3(snapshot('older'));
      check(!await old && S.cur.raw === 'latest', 'last refresh wins');
      const done4 = defer('read_text'); const pending = refreshCurrent();
      enterEdit(); type('fresh'); done4(snapshot('older'));
      check(!await pending && ed.value === 'fresh' && S.editDirty, 'draft outranks pending refresh');
      break;
    }
    case 'context-target': {
      await draft(); setView('tree');
      const invokeMenu = () => {
        const b = document.querySelector('[data-rel="B.md"]');
        b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        const del = [...document.querySelectorAll('#ctxMenu button')].find(n => n.textContent.includes(t('ctx.delete')));
        if (!del) throw Error('missing delete target');
        del.click();
      };
      invokeMenu(); await wait();
      check(document.querySelector('dialog .ask-sub')?.textContent.includes('B.md') && document.activeElement.dataset.a === 'cancel', 'delete targets B only; default cancel');
      await dialog('cancel');
      check(!calls('delete_file').length && S.cur.abs.endsWith('A.md') && S.editDirty, 'cancel B preserves A');
      invokeMenu(); await dialog('ok');
      check(calls('delete_file').length === 1 && calls('delete_file')[0]?.p.rel === 'B.md' && S.cur.abs.endsWith(file) && S.editDirty, 'confirmed delete B never switches A');
      break;
    }
    case 'delete-key':
      await open(); openFind(); key($id('findInput'),'Delete'); await wait();
      check(!document.querySelector('dialog') && !calls('delete_file').length,'Delete in Find is text-only');
      closeFind(); key(document.body,'Delete'); await dialog('cancel');
      check(!calls('delete_file').length, 'keyboard cancel no writes');
      break;
    case 'rename-across-roots': {
      await draft(); const a = S.cur.abs, root = tab().rootPath; toggleFavorite(a);
      await loadRoot({name:'Elsewhere',path:'D:\\Other',id:'b'});
      const job = renameDoc(); await wait(); $q('.ask-input').value = 'renamed.md'; await dialog('ok'); await job;
      const b = root + '\\renamed.md';
      check(calls('rename_file')[0]?.p.root === root && S.cur.abs === b && S.activeKey === b, 'rename in owning root');
      check(S.favorites.includes(b) && !S.favorites.includes(a) && S.recent.includes(b) && ed.value.endsWith('draft'), 'favorites, recents and draft migrated');
      check(await saveEdit() && mock.files['renamed.md'].endsWith('draft') && calls('write_text')[0].p.root === root, 'save uses same owning root');
      break;
    }
    case 'update-gate': {
      await draft(); const a = runUpdate({}); await dialog('cancel'); await a;
      check(!calls('update_install').length && !calls('allow_close').length && S.editDirty, 'cancelled update never installs');
      mock.intercept.write_text = () => { throw 'WRITE_BUSY'; };
      const b = runUpdate({}); await dialog('save'); await b;
      check(!calls('update_install').length && !calls('allow_close').length && S.editDirty, 'write error blocks install');
      delete mock.intercept.write_text; const c = runUpdate({}); await dialog('save'); await c;
      check(calls('update_install').length === 1 && calls('allow_close').length === 1 && !anyDirty(), 'successful update exits exactly once');
      break;
    }
    case 'switch-discard': {
      await draft(); const a = openInRoot('B.md'); await dialog('cancel');
      check(!await a && S.tabs.length === 1 && S.editDirty && ed.value.endsWith('draft'), 'switch cancellation leaves no ghost tab');
      check(!await openInRoot('missing.md') && S.tabs.length === 1 && S.cur.raw === orig && S.editDirty, 'read failure leaves active editor alone');
      const b = openInRoot('B.md'); await dialog('discard'); check(await b,'switch to B');
      await open();
      check(S.cur.raw === orig && !S.editing && !anyDirty() && !tab().draft, 'discard is final');
      break;
    }
    case 'save-as-open-target': {
      await openInRoot('B.md'); await draft(); mock.intercept.pick_save = () => 'D:\\Docs\\B.md';
      const job = saveAsDoc(); await dialog('ok');
      check(await job && getTab('D:\\Docs\\B.md').raw === ed.value && S.editDirty && mock.files[file] === orig, 'open destination snapshot updated, source dirty');
      const b = getTab('D:\\Docs\\B.md'); b.draft = 'newer'; b.editDirty = true;
      check(!await saveAsDoc() && countWrites() === 1 && b.draft === 'newer', 'dirty destination protected');
      break;
    }
    case 'conflict-safe': {
      await draft(); const mine = ed.value, disk = mock.files[file] = 'external change';
      const one = saveEdit(); await wait();
      check(document.activeElement.dataset.a === 'cancel' && $qa('.compare-grid section').length === 2, 'compare defaults to continue editing');
      await dialog('cancel'); check(!await one && ed.value === mine && mock.files[file] === disk && S.editDirty,'cancel keeps both versions');
      const two = saveEdit(); await dialog('overwrite'); mock.files[file] = 'external twice'; await dialog('ok');
      check(!await two && S.editDirty && mock.files[file] === 'external twice','second external change defeats confirmation');
      mock.intercept.copy_draft = () => { throw 'COPY_VERIFY_FAILED'; };
      const three = saveEdit(); await dialog('both');
      check(!await three && S.editDirty && mock.files[file] === 'external twice','copy readback failure keeps draft');
      delete mock.intercept.copy_draft;
      const both = saveEdit(); await dialog('both');
      check(await both && S.cur.raw === 'external twice' && mock.files[file + '.copy.md'] === mine && !anyDirty() && !S.editing,'both retained; disk version reopened; copy verified');
      break;
    }
    case 'conflict-overwrite': {
      await draft(); const mine = ed.value; mock.files[file] = 'external';
      const save = saveEdit(); await dialog('overwrite'); await dialog('ok');
      check(await save && mock.files[file] === mine && !S.editDirty && calls('write_text')[1].p.expected === 'rexternal','overwrite checks reviewed revision');
      break;
    }
    case 'watch-burst':
      await open(); mock.files[file] = 'external1'; await onFsChanged(S.cur.abs);
      await wait(15); mock.files[file] = 'external2'; await onFsChanged(S.cur.abs);
      await wait(180);
      check(S.cur.raw === 'external2', 'latest rapid disk change visible');
      enterEdit();type('mine'); await saveEdit();
      mock.files[file] = 'right after save'; await onFsChanged(S.cur.abs);await wait(180);
      check(tab().stale && ed.value === 'mine', 'external immediately after save protected');
      break;
    case 'edit-find-undo':
      await draft(); check(key(ed,'h',true), 'Ctrl+H intercepted');
      $id('editFindQ').value = 'alpha'; $id('editFindQ').dispatchEvent(new Event('input')); $id('editFindR').value = 'beta'; $id('editFindAll').click();
      check(!ed.value.includes('alpha') && ed.value.split('beta').length === 3, 'replace all');
      doUndo(); check(ed.value === orig + ' draft', 'undo entire replacement');
      closeEditFind(); const value = ed.value;
      key(ed,'Tab',true); await wait();
      check(ed.value === value,'Ctrl+Tab does not insert spaces');
      break;
    case 'typing-watch': {
      await open(); enterEdit(); await wait(); const before = calls('watch_file').length;
      const node = document.querySelector('#tabBar .tab');
      for (let i = 0; i < 1000; i++) type(ed.value + 'x');
      await wait(50);
      check(node === document.querySelector('#tabBar .tab') && calls('watch_file').length === before, '1000 inputs: no tab rebuild or watch IPC');
      doUndo(); check(ed.value === orig && !S.editDirty, 'one continuous undo restores group start');
      break;
    }
    case 'scroll-find': {
      mock.files[file] = '# Start\n\n一起**看山**吧。\n\n' + Array.from({length:60},(_,i)=> '## Part ' + i + '\n\n' + 'content '.repeat(40)).join('\n\n');
      await open(); await wait(120);
      const rd = $id('readerInner'); rd.scrollTop = 1170; await wait(190);
      check(rd.scrollTop > 1120 && readerProgress()>0 && readerProgress()<100, 'reader progress');
      const y = rd.scrollTop;
      openFind(); runFind('一起看山');
      check($id('findCount').textContent === '1/1' && $qa('mark.srh-hit.now').length === 2, 'markup-spanning query counts once');
      closeFind(); await wait(); check(Math.abs(rd.scrollTop - y) < 2,'return to pre-search scroll');
      await openInRoot('B.md'); check($id('findCount').textContent === '0/0' && !S.find.hits.length && rd.scrollTop === 0,'new doc reset');
      await open(); await wait(120); check(Math.abs(rd.scrollTop - y) < 2, 'tab scroll restored');
      break;
    }
    case 'library-late': {
      S.search.q = 'first'; const resolve = defer('search_library');const one = runLibrarySearch();
      const row = {path:'D:\\Docs\\A.md',text:'alpha',line:7};
      mock.intercept.search_library = () => ({hits:[row],skipped:3}); S.search.q='alpha';await runLibrarySearch();
      resolve({hits:[{path:'bad'}]});await one;
      check(S.search.hits[0].path === row.path && S.search.skipped===3, 'stale search discarded');
      await jumpToHit(row);
      check(S.find.idx===1 && $id('findCount').textContent==='2/2','jump matches selected line');
      break;
    }
    case 'offline-library': {
      const offline={name:'Offline',path:'X:\\offline',id:'offline'};
      const online={name:'Online',path:'D:\\online',id:'online'};
      mock.intercept.load_roots=()=>[offline,online];
      mock.intercept.list_md_tree=p=>{if(p.root===offline.path)throw 'disk unavailable';return {tree:[],skipped:3,truncated:true}};
      await loadLibraries();check(S.root.rootPath===online.path && S.roots.length===2 && $q('.library-retry button') && $q('.library-note'),'offline entry and scan note');
      await registerFolder({name:'Added',path:'D:\\add',id:'added'});
      check(calls('save_roots')[0].p.roots.length===3,'new folder preserves disconnected root');
      mock.intercept.load_roots=()=>{throw 'ROOTS_INVALID'};await loadLibraries();
      await registerFolder(online);check(calls('save_roots').length===1 && S.rootsInvalid,'invalid config is not overwritten');
      break;
    }
    case 'tech-focus': {
      const ticks=String.fromCharCode(96).repeat(3);
      mock.files[file] = '# Code\n\nFirst text.\n\nSecond text.\n\n'+ticks+'js\nlet a=1;\nlet b=2;\n'+ticks+'\n\n|'+('abc|').repeat(18)+'\n|'+('---|').repeat(18)+'\n|'+('abc|').repeat(18);
      S.codeLn=true;await open();const table=document.querySelector('.md-table-wrap');
      check(table?.tabIndex===0 && table.scrollWidth > table.clientWidth && getComputedStyle(table).overflowX==='auto','wide table scrolls alone');
      check($qa('#readerInner .code-line').length===2 && $q('.code-copy')?.clientWidth>14,'code rows and copy control');
      setFocusMode(true);const ps=$qa('.markdown-body p');ps[0].dispatchEvent(new PointerEvent('pointerover',{bubbles:true}));
      check(+getComputedStyle(ps[0]).opacity > +getComputedStyle(ps[1]).opacity,'focus fades siblings not article');
      break;
    }
    case 'typewriter':
      await open(); enterEdit(); applyTypewriter(true); type('同一行不断换行的中文句子。'.repeat(450));
      ed.setSelectionRange(3500,3500); typewriterFollow(); await wait(180);
      check(ed.scrollTop>300,'soft-wrap caret tracking');
      break;
    case 'drag-overlay':
      for(const type of ['enter','over','over','over','leave']) mock.drop({ payload: {type} });
      check(!document.body.classList.contains('dragover'),'drag leave clears repeated over');
      applySideMode('hidden'); check($id('side').inert && $id('shadowRail').inert, 'both hidden surfaces inert');
      applySideMode('rail'); check($id('side').inert && !$id('shadowRail').inert, 'only rail focusable');
      break;
    case 'export-versions': {
      check($id('btnExportHtml').disabled && $id('btnExportPdf').disabled && $id('btnPrint').disabled,'no doc export disabled');
      await draft(); type('# DRAFT_UNIQUE_945\n\nnew content'); const v = ed.value;
      check(!$id('btnExportHtml').disabled && !$id('btnExportPdf').disabled && !$id('btnPrint').disabled,'open doc export enabled');
      const export1 = exportCurrentHtml(); await dialog('draft');await export1;
      const export2 = exportCurrentHtml(); await dialog('saved');await export2;
      const [one,two]=calls('export_file').map(c=>c.p.content);
      check(one.includes('DRAFT_UNIQUE_945') && !two.includes('DRAFT_UNIQUE_945') && two.includes('alpha'),'draft and saved export differ');
      check(!countWrites() && ed.value===v && S.editDirty,'export never writes source');
      const closing = closeTab(S.cur.abs);await dialog('discard');await closing;
      check($id('btnExportHtml').disabled && $id('btnExportPdf').disabled && $id('btnPrint').disabled,'closed doc export disabled');
      break;
    }
    case 'moved':
      await draft();
      mock.files['Moved.md']=mock.files[file];delete mock.files[file];
      mock.intercept.pick_file=()=>({path:'D:\\Docs\\Moved.md'});
      { const p = saveEdit(); await dialog('locate');await p;await wait(40); }
      check(S.cur.abs.endsWith('Moved.md') && S.editDirty && ed.value.endsWith('draft') && !mock.files[file], 'locate identical file; original not recreated');
      check(await saveEdit() && mock.files['Moved.md'].endsWith('draft'), 'explicit save to located file');
      break;
    case 'rename-changed':
      await draft();mock.files[file]='outside';
      { const job=renameDoc();await wait();$q('.ask-input').value='other';await dialog('ok');await job; }
      check(mock.files[file]==='outside' && !mock.files['other.md'] && S.editDirty && tab().stale, 'external change blocks rename');
      break;
    case 'new-file': {
      await open(); const job = newDoc(); await wait(); $q('.ask-input').value='新作'; await dialog('ok'); await job;
      check(S.cur.abs.endsWith('新作.md') && S.editing && ed.value.includes('新作'),'default extension on new document');
      break;
    }
    case 'shortcut-languages':
      await open();enterEdit();
      for(const lang of ['en','ja','zh']) {
        setLang(lang);
        check($id('dockEdit').getAttribute('aria-label') === t('edit.save') && $id('railEdit').getAttribute('aria-label') === t('edit.save'), 'localized save label '+lang);
      }
      check(!document.querySelector('#tabBar button button') && !document.querySelector('button.tree-item button'), 'no nested controls');
      check(!document.querySelectorAll('dialog').length,'no dialog stuck'); break;
    case 'multi-open':
      mock.drop({payload:{type:'drop',paths:['D:\\Docs\\A.md','D:\\Docs\\no.bmp','D:\\Docs\\B.md']}});
      await wait(120);
      check(S.tabs.length===2 && S.activeKey.endsWith('B.md'), 'multiple drop filters unsupported and preserves order');
      mock.listeners['open-file']({payload:'D:\\Docs\\C.md'});await wait(80);
      check(S.tabs.length===3 && S.activeKey.endsWith('C.md'), 'warm event after boot');
      break;
    case 'layout-anchor': {
      mock.files[file] = '# Beginning\\n\\n' + Array.from({length: 80}, (_, i) =>
        'Line ' + i + ' ' + 'A smooth change between workspaces. '.repeat(6)).join('\\n\\n');
      await open(); await wait(100);
      const rd = $id('readerInner');
      rd.scrollTop = 3900; await wait(80);
      const first = visibleParagraph();
      applySideMode('rail'); await wait(110);
      check(first && visibleParagraph()?.node === first.node, 'same paragraph after sidebar reflow');
      $q('[data-page-choice="classic"]').click(); await wait(80);
      check(visibleParagraph()?.node === first.node && LS.get('sr_page_style') === 'classic', 'classic retains paragraph');
      enterEdit(); type(ed.value + ' draft'); const value = ed.value;
      check(editLayout === 'source', 'classic prefers single source pane');
      $q('[data-page-choice="studio"]').click(); await wait(90);
      check(editLayout === 'split' && ed.value === value && S.editDirty && !countWrites(), 'changing views cannot commit or discard text');
      break;
    }
    case 'layout':
      await open(); await wait(80);
      const side=$id(S.sideMode==='expanded'?'side':'shadowRail'),sideRight=side.getBoundingClientRect().right;
      check($q('#readerInner .markdown-body').getBoundingClientRect().left >= sideRight - 1,'reading clear of nav');
      enterEdit();await wait(180);
      check(ed.getBoundingClientRect().left >= sideRight - 1 && ed.clientWidth>180,'editing clear of nav');
      const dock=$id('prismDock'), b=dock.getBoundingClientRect();
      check(b.left>=0 && b.right<=innerWidth && dock.scrollWidth<=dock.clientWidth+1,'dock within width');
      check(document.body.scrollWidth<=innerWidth + 1,'no page overflow');
      check(ed.clientHeight >= 130,'sufficient writing space even in small window');
      if (innerHeight <= 445) {
        const rail = $id('shadowRail');
        check(rail.scrollHeight <= rail.clientHeight + 1, 'all rail buttons reachable at minimum height');
        check($id('editMode').getBoundingClientRect().bottom < ed.getBoundingClientRect().top, 'mode switch does not cover text');
      }
      break;
    case 'media-href-decode': {
      const prevConvert = window.__TAURI__.core.convertFileSrc;
      window.__TAURI__.core.convertFileSrc = p => 'http://asset.localhost/' + encodeURIComponent(p);
      try {
        const md = [
          '![图片 1](20%20素材库/peng_微信聊天图片_20261226/01_215930_我.png)',
          '![encoded-cn](%E7%B4%A0%E6%9D%90/a%20b.png?v=1#top)',
          '![raw-space](<20 素材库/a b.png>)',
          '![pct](20%20素材库/100%/a.png)',
          '<img alt="html-img" src="20%20素材库/html%20img.png">',
          '![file-uri](file:///C:/Users/sai/Desktop/20%20素材库/a.png)',
          '![remote](https://example.com/a%20b.png)',
        ].join('\n\n');
        const { body } = createArticle(md, '\\\\?\\D:\\Docs\\note.md');
        const srcs = new Map([...body.querySelectorAll('img')].map(im => [im.getAttribute('alt'), im.getAttribute('src')]));
        const dec = key => decodeURIComponent(String(srcs.get(key) || '').replace(/^http:\/\/asset\.localhost\//, ''));
        check(!String(srcs.get('图片 1')).includes('%2520'), 'no double-encoded %20');
        check(dec('图片 1') === 'D:\\Docs\\20 素材库\\peng_微信聊天图片_20261226\\01_215930_我.png', 'encoded space + CJK');
        check(dec('encoded-cn') === 'D:\\Docs\\素材\\a b.png', 'encoded UTF-8 + query/hash strip');
        check(dec('raw-space') === 'D:\\Docs\\20 素材库\\a b.png', 'angle-bracket raw space');
        check(dec('pct') === 'D:\\Docs\\20 素材库\\100%\\a.png', 'literal percent tolerated');
        check(dec('html-img') === 'D:\\Docs\\20 素材库\\html img.png', 'raw html img decoded');
        check(dec('file-uri') === 'C:\\Users\\sai\\Desktop\\20 素材库\\a.png', 'file:// URI decoded');
        check(srcs.get('remote') === 'https://example.com/a%20b.png', 'remote URL untouched');
        check(normLocalMediaPath('D:\\Docs\\100%20literal.md') === 'D:\\Docs\\100%20literal.md', 'fs norm preserves literal %20');
      } finally {
        if (prevConvert === undefined) delete window.__TAURI__.core.convertFileSrc;
        else window.__TAURI__.core.convertFileSrc = prevConvert;
      }
      break;
    }
    default: throw Error('Unknown case');
    }
    check(!mock.silenced.length,'no uncaught JS error');
    return {ok:true,checks};
  } catch (err) { return {ok:false,checks,error:String(err),errors:mock.silenced}; }
};
