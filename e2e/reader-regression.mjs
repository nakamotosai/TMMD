// node e2e/reader-regression.mjs → open printed local URL. Ctrl+C to stop.
// Serves only in-memory test files and reader assets on 127.0.0.1. No app process,
// update request, file picker, native write, clipboard or real document is needed.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const from = name => new URL(name, import.meta.url);
const read = name => readFile(from(name), 'utf8');
const fixture = await read('./reader-fixture.js');
const contract = await read('./reader-contract.js');
const index = await read('../ui-reader/index.html');
const anchor = '<script src="app.js" defer></script>';
if (!index.includes(anchor)) throw Error('Reader entry point changed. Check the fixture injection.');
const harness = index.replace(anchor, '<script src="fixture.js" defer></script>' + anchor +
  '<script src="contract.js" defer></script>');
const suite = Array.from(contract.matchAll(/^\s*case '([^']+)':/gm), m => m[1])
  .filter(name => name !== 'layout').map(name => [name, 1100, 780]);
for (const w of [1440, 1100, 880, 760, 520, 390]) suite.push(['layout', w, 720]);
suite.push(['layout', 520, 360]);

async function runSuite(cases) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const results = window.results = Object.create(null);
  const title = document.getElementById('summary');
  const log = document.getElementById('log');
  for (const [name, w, h] of cases) {
    const key = name === 'layout' ? name + '-' + w + 'x' + h : name;
    const frame = document.createElement('iframe');
    frame.width = w;
    frame.height = h;
    frame.title = key;
    frame.src = '/harness.html';
    document.body.appendChild(frame);
    title.textContent = Object.keys(results).length + ' / ' + cases.length + ' · ' + key;
    try {
      const ctx = frame.contentWindow;
      const started = performance.now();
      while (!ctx.mock?.calls.some(call => call.n === 'pending_open')) {
        if (performance.now() - started > 8000) throw Error('Reader boot timeout');
        await sleep(30);
      }
      results[key] = await Promise.race([
        ctx.readerScenario(name),
        sleep(10000).then(() => { throw Error('Scenario timeout'); }),
      ]);
    } catch (error) {
      results[key] = { ok: false, error: String(error) };
    } finally {
      frame.remove();
    }
    const r = results[key];
    const line = document.createElement('li');
    line.textContent = (r.ok ? 'PASS  ' : 'FAIL  ') + key + (r.ok ? '' : ' · ' + r.error);
    if (!r.ok) line.style.color = '#b32f22';
    log.appendChild(line);
  }
  const passed = Object.values(results).filter(r => r.ok).length;
  title.textContent = passed + ' / ' + cases.length + ' passed';
  document.body.dataset.complete = 'yes';
  document.getElementById('results').textContent = JSON.stringify(results, null, 2);
}
const pages = new Map([
  ['/', '<!doctype html><meta charset="utf-8"><title>TMMD | Reader contracts</title>' +
    '<style>body{font:14px/1.5 system-ui;margin:2em}iframe{position:fixed;top:0;left:0;opacity:0;pointer-events:none;border:0}</style>' +
    '<h1>TMMD · Reader contracts</h1><h2 id="summary"></h2><ol id="log"></ol>' +
    '<details><summary>JSON</summary><pre id="results"></pre></details><script src="/runner.js"></script>'],
  ['/harness.html', harness],
  ['/runner.js', '(' + runSuite.toString() + ')(' + JSON.stringify(suite) + ')'],
  ['/fixture.js', fixture],
  ['/contract.js', contract],
]);
for (const file of ['app.css', 'app.js', 'vendor/marked.min.js', 'vendor/katex.min.css',
  'vendor/katex.min.js', 'vendor/highlight.min.js', 'vendor/hljs-atom-one-dark.min.css', 'icons/favicon.png']) {
  pages.set('/' + file, await readFile(from('../ui-reader/' + file)));
}
const server = createServer((req, res) => {
  const path = req.url;
  if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + server.address().port || !pages.has(path)) {
    res.writeHead(404); res.end(); return;
  }
  const mime = path.endsWith('.js') ? 'text/javascript; charset=utf-8' :
    path.endsWith('.css') ? 'text/css; charset=utf-8' : path.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8';
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'self'; object-src 'none'" });
  res.end(pages.get(path));
});
server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port + '/'));
