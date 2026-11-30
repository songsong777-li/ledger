// 截取「我的 → 自动记账设置」指南页，检查排版
const http = require('http');
const { spawn } = require('child_process');

const TARGET = process.argv[2] || 'http://127.0.0.1:8765/';
const OUT = process.argv[3] || 'shots/11-guide.png';
const PORT = 9347;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const httpJson = p => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${PORT}${p}`, res => {
    let d = ''; res.on('data', c => d += c);
    res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

(async () => {
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=C:/Users/李劲松/WorkBuddy/记账软件/.tmp-profile2',
    'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await httpJson('/json/list');
      const page = list.find(t => t.type === 'page');
      if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch (e) {}
    await sleep(250);
  }
  if (!wsUrl) { console.log('FAIL: Chrome 未就绪'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const raw = typeof ev === 'string' ? ev : (ev.data || ev);
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });

  await send('Page.navigate', { url: TARGET });
  await sleep(2500);

  const evaluate = expr => send('Runtime.evaluate', {
    expression: expr, returnByValue: true, awaitPromise: true,
  }).then(r => r?.result?.value);

  // 进「我的」→ 点「自动记账设置」
  const ok = await evaluate(`(() => {
    const tabs = [...document.querySelectorAll('.tabbar button, [data-tab]')];
    const mine = tabs.find(b => /我的/.test(b.textContent)) || tabs[tabs.length - 1];
    if (!mine) return 'no-tab';
    mine.click();
    return 'clicked';
  })()`);
  await sleep(700);
  const entered = await evaluate(`(() => {
    const el = document.querySelector('#mAuto');
    if (!el) return 'no-mAuto';
    el.click();
    return 'clicked';
  })()`);
  await sleep(900);
  const title = await evaluate(`document.body.innerText.slice(0, 40).replace(/\\s+/g, ' ')`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot?.data) {
    require('fs').writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
    console.log('截图:', OUT);
  }
  console.log('tab:', ok, '| mAuto:', entered, '| 首屏:', title);

  // 再滚到第二屏截一张
  await evaluate(`window.scrollTo(0, 700)`);
  await sleep(500);
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  if (shot2?.data) {
    require('fs').writeFileSync(OUT.replace('.png', '-2.png'), Buffer.from(shot2.data, 'base64'));
    console.log('截图:', OUT.replace('.png', '-2.png'));
  }

  chrome.kill();
  process.exit(0);
})();
