/**
 * 截任意页面（含暗色），用于检查排版
 * 用法: node tools/shot_page.js <url> <outName> [--dark]
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const URL_TARGET = process.argv[2] || 'http://127.0.0.1:8765/setup.html';
const NAME = process.argv[3] || 'page';
const DARK = process.argv.includes('--dark');
const CDP = 9300 + Math.floor(Math.random() * 90);
const OUT = path.join(__dirname, '..', 'shots');
if (!fs.existsSync(OUT)) fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const json = p => new Promise((res, rej) => {
  http.get(`http://127.0.0.1:${CDP}${p}`, r => {
    let d = ''; r.on('data', c => d += c);
    r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
  }).on('error', rej);
});

(async () => {
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox', `--remote-debugging-port=${CDP}`,
    '--user-data-dir=' + path.join(os.tmpdir(), 'shotp-' + Date.now()), 'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await json('/json/list');
      const pg = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pg) { wsUrl = pg.webSocketDebuggerUrl; break; }
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', e => {
    const raw = typeof e === 'string' ? e : (e.data || e);
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise(r => ws.addEventListener('open', r));

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  if (DARK) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Page.navigate', { url: URL_TARGET });
  await sleep(1800);

  const h = await send('Runtime.evaluate', {
    expression: 'Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)',
    returnByValue: true,
  });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: Math.min(h?.result?.value || 844, 4000), deviceScaleFactor: 2, mobile: true,
  });
  await sleep(500);

  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  const file = path.join(OUT, `${NAME}${DARK ? '-dark' : ''}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('saved', file);
  ws.close(); chrome.kill(); process.exit(0);
})().catch(e => { console.error(e.message); process.exit(1); });
