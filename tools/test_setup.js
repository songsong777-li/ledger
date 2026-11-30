/**
 * 操作清单页（setup.html）测试：渲染 / 勾选记忆 / 链接前缀 / 入口可达性
 * 用法: node tools/test_setup.js [baseUrl]
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const HTTP_PORT = 8767;
const CDP_PORT = 9300 + Math.floor(Math.random() * 90);
const REMOTE = process.argv[2] || '';
const BASE = REMOTE || `http://127.0.0.1:${HTTP_PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};

function startServer() {
  return new Promise(res => {
    const srv = http.createServer((req, rsp) => {
      let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
      if (p === '/' || p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        rsp.writeHead(404); rsp.end('nf'); return;
      }
      rsp.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(rsp);
    });
    srv.listen(HTTP_PORT, '127.0.0.1', () => res(srv));
  });
}

function httpJson(p) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${CDP_PORT}${p}`, r => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

let pass = 0, fail = 0;
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log('  ✅', name, detail === undefined ? '' : detail); }
  else { fail++; console.log('  ❌', name, detail === undefined ? '' : detail); }
};

(async () => {
  const srv = REMOTE ? { close() {} } : await startServer();
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${CDP_PORT}`,
    '--user-data-dir=' + path.join(os.tmpdir(), 'setuptest-' + Date.now()),
    'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); srv.close(); process.exit(1); }

  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.addEventListener('message', ev => {
    const raw = typeof ev === 'string' ? ev : (ev.data || ev);
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(m.params?.exceptionDetails?.exception?.description || 'exception');
    }
  });
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise(r => ws.addEventListener('open', r));

  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');

  console.log(`\n=== 操作清单页（${BASE}） ===`);

  await send('Page.navigate', { url: BASE + 'setup.html' });
  await sleep(1800);

  check('标题正确', (await ev('document.title')).includes('操作清单'));
  check('步骤卡 7 个', (await ev(`document.querySelectorAll('.card[data-step]').length`)) === 7);
  check('初始进度 0/7', (await ev(`document.getElementById('barText').textContent`)).includes('0 / 7'));
  check('链接前缀是 ?text=', (await ev(`document.getElementById('linkPrefix').textContent`)).endsWith('?text='));

  // 勾两个，刷新后仍在
  await ev(`document.querySelector('[data-step="backup"] .chk').click(); document.querySelector('[data-step="icon"] .chk').click();`);
  await sleep(200);
  check('勾选后进度 2/7', (await ev(`document.getElementById('barText').textContent`)).includes('2 / 7'));

  await send('Page.reload');
  await sleep(1600);
  check('刷新后勾选被记住', (await ev(`document.getElementById('barText').textContent`)).includes('2 / 7'));
  check('已完成的卡片有 done 样式', (await ev(`document.querySelectorAll('.card.done').length`)) === 2);

  // 重置
  await ev(`document.getElementById('reset').click()`);
  await sleep(200);
  check('重置后回到 0/7', (await ev(`document.getElementById('barText').textContent`)).includes('0 / 7'));

  // 从账本进入：我的 → 自动记账设置 → 应有清单按钮
  await send('Page.navigate', { url: BASE });
  await sleep(2200);
  const hasBtn = await ev(`(async () => {
    document.querySelector('.tab[data-page="mine"]').click();
    await new Promise(r => setTimeout(r, 600));
    document.getElementById('mAuto').click();
    await new Promise(r => setTimeout(r, 600));
    return !!document.getElementById('auGuide');
  })()`);
  check('账本内「自动记账设置」里有清单入口', hasBtn === true);

  check('全程无 JS 异常', errors.length === 0, errors.join(' | '));

  console.log(`\n=== 结果: ${pass}/${pass + fail} 通过, ${fail} 失败 ===\n`);
  ws.close(); chrome.kill(); srv.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试崩溃:', e.message); process.exit(1); });
