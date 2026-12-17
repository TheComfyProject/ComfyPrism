// v1.2 real-Chromium E2E via CDP: send/reply render, pack import,
// document load + CSV total, settings, desktop + 390px screenshots,
// and a check that zero external requests are made.
// Run: node tools/e2e_v12.mjs
import { spawn } from 'child_process';
import { writeFileSync, mkdirSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shots = join(root, 'screenshots-v1.2');
mkdirSync(shots, { recursive: true });
const html = 'file://' + join(root, '..', 'your_files', 'ComfyPrism_v1.2.html');
const PORT = 9333;
// Fresh profile each run: a leftover profile turns the pack import
// into an 'Updated' toast without the version the check asserts.
rmSync('/tmp/prism-e2e-profile', { recursive: true, force: true });
const chrome = spawn(process.env.HOME + '/.cache/puppeteer/chrome-headless-shell/linux-160.0.8195.19/chrome-headless-shell-linux64/chrome-headless-shell', [
  '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=' + PORT,
  '--user-data-dir=/tmp/prism-e2e-profile',
  '--window-size=1280,860', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let ws, msgId = 0;
const pending = new Map();
const requests = [];
const consoleErrors = [];
function send(method, params = {}) {
  const id = ++msgId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evalJs(expr) {
  const r = await send('Runtime.evaluate',
    { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails)
    throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shots, name), Buffer.from(r.data, 'base64'));
  console.log('screenshot', name);
}
const results = [];
const check = (name, cond, detail = '') => {
  results.push([name, !!cond, detail]);
  console.log((cond ? 'PASS' : 'FAIL'), name, detail);
};
try {
  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (targets.length) break;
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  const page = targets.find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(JSON.stringify(m.error)));
      else resolve(m.result);
    } else if (m.method === 'Network.requestWillBeSent') {
      requests.push(m.params.request.url);
    } else if (m.method === 'Runtime.consoleAPICalled' &&
               m.params.type === 'error') {
      consoleErrors.push(m.params.args.map(a => a.value || a.description).join(' '));
    } else if (m.method === 'Runtime.exceptionThrown') {
      consoleErrors.push('exception: ' +
        (m.params.exceptionDetails.exception?.description || ''));
    }
  });
  await send('Page.enable');
  await send('Network.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Page.navigate', { url: html });
  await sleep(2500);

  check('page loads, version v1.2 shown',
    await evalJs(`document.querySelector('.ver').textContent.trim() === 'v1.2'`));
  check('attach button exists',
    await evalJs(`!!document.getElementById('attach-btn')`));

  const ask = async (q) => {
    await evalJs(`(() => { const i = document.getElementById('input');
      i.value = ${JSON.stringify(q)};
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('send').click(); })()`);
    await sleep(1600);
    return evalJs(`(() => { const rows = document.querySelectorAll('#log .row.assistant, #log .assistant');
      const all = document.getElementById('log').innerText;
      return all.slice(-1200); })()`);
  };

  let out = await ask('3,000円の3割引はいくら？');
  check('core calc reply renders (2100)', /2,?100/.test(out), out.slice(-200));
  out = await ask('さっき何の話してたっけ');
  check('context recall renders', /割引|3,000|計算/.test(out), out.slice(-200));

  // import Groovebox pack through the attach input (routes to shelf)
  const setFiles = async (selector, files) => {
    const doc = await send('DOM.getDocument');
    const node = await send('DOM.querySelector',
      { nodeId: doc.root.nodeId, selector });
    await send('DOM.setFileInputFiles', { nodeId: node.nodeId, files });
    await evalJs(`document.querySelector(${JSON.stringify(selector)})
      .dispatchEvent(new Event('change', { bubbles: true }))`);
    await sleep(2500);
  };
  await setFiles('#attach-file',
    [join(root, '..', 'your_files', 'Groovebox.cpack')]);
  const toast1 = await evalJs(`document.getElementById('toast').textContent`);
  check('pack import toast shows name/version/counts',
    /Groovebox/.test(toast1) && /1\.2\.0/.test(toast1) && /1,661/.test(toast1),
    toast1);
  out = await ask('サイドチェインって何のため？');
  check('pack answer renders (sidechain purpose)',
    /キック|ベース|スペース|ダッキング/.test(out), out.slice(-300));
  await shot('desktop-pack-answer.png');

  // broken pack is refused with a reason
  writeFileSync('/tmp/broken.cpack', '{"format":"comfyprism.cpack","version":2,"manifest":{},"knowledge":[]}');
  await setFiles('#attach-file', ['/tmp/broken.cpack']);
  const toast2 = await evalJs(`document.getElementById('toast').textContent`);
  check('broken pack refused with reason', /失敗|Failed/.test(toast2), toast2);

  // document load: CSV totals + chip
  await setFiles('#attach-file', ['/tmp/sales.csv']);
  const chip = await evalJs(`(() => { const c = document.getElementById('doc-chip');
    return c.classList.contains('show') ? c.innerText : ''; })()`);
  check('doc chip shows file name and size', /sales\.csv/.test(chip), chip);
  out = await ask('売上の合計を出して');
  check('CSV total answers 3500', /3,?500/.test(out), out.slice(-300));
  await shot('desktop-csv.png');

  // document load: md summary/search
  await setFiles('#attach-file', ['/tmp/memo.md']);
  out = await ask('予算について書いてある？');
  check('keyword search finds budget line', /300万/.test(out), out.slice(-300));

  // settings opens
  await evalJs(`(() => { const b = [...document.querySelectorAll('button')]
    .find(x => /設定|Settings/.test(x.textContent + (x.title || '') + (x.getAttribute('aria-label') || '')));
    if (b) b.click(); return !!b; })()`);
  await sleep(800);
  const settingsVisible = await evalJs(`(() => {
    const o = document.getElementById('settings-overlay');
    return o && getComputedStyle(o).display !== 'none' &&
      o.innerText.length > 50; })()`);
  check('settings dialog opens', settingsVisible);
  await shot('desktop-settings.png');
  await evalJs(`document.getElementById('settings-overlay').click()`);
  await sleep(400);

  // mobile 390px
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(600);
  const overflow = await evalJs(
    `document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check('no horizontal overflow at 390px', overflow <= 1, 'overflow=' + overflow);
  await shot('mobile-390.png');
  await send('Emulation.clearDeviceMetricsOverride');

  const external = requests.filter(u =>
    !/^(file:|data:|blob:|about:)/.test(u));
  check('zero external requests', external.length === 0,
    external.join(', ') || requests.length + ' local requests');
  check('no console errors', consoleErrors.length === 0,
    consoleErrors.join(' | ').slice(0, 300));
} finally {
  try { ws && ws.close(); } catch (e) { /* noop */ }
  chrome.kill();
}
const failed = results.filter(r => !r[1]);
console.log(`\nE2E: ${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
