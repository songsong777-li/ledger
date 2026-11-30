/**
 * 阶段 1：等待用户在独立浏览器里登录 GitHub
 * 登录成功后导航到 Personal Access Token 创建页，并 dump 表单结构
 * 用法：node tools/gh_wait_login.js [超时分钟]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9444;
const TIMEOUT_MIN = Number(process.argv[2] || 12);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function httpJson(p) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${PORT}${p}`, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function connect() {
  let wsUrl = null;
  for (let i = 0; i < 20; i++) {
    try {
      const list = await httpJson('/json/list');
      const pg = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pg) { wsUrl = pg.webSocketDebuggerUrl; break; }
    } catch (e) {}
    await sleep(400);
  }
  if (!wsUrl) throw new Error('浏览器调试端口未就绪');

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
  await new Promise(r => ws.addEventListener('open', r));
  return { ws, send };
}

(async () => {
  const { ws, send } = await connect();
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r?.exceptionDetails) return { __err: r.exceptionDetails.exception?.description || 'eval error' };
    return r?.result?.value;
  };

  console.log('开始等待登录（最多 ' + TIMEOUT_MIN + ' 分钟）...');
  const deadline = Date.now() + TIMEOUT_MIN * 60000;
  let login = '';
  let tick = 0;

  while (Date.now() < deadline) {
    const st = await ev(`(() => {
      const m = document.querySelector('meta[name="user-login"]');
      return { login: m ? m.getAttribute('content') : '', url: location.href };
    })()`);
    if (st && st.login) { login = st.login; break; }
    tick++;
    if (tick % 6 === 0) console.log('  等待中... (' + Math.round((Date.now() - (deadline - TIMEOUT_MIN * 60000)) / 1000) + 's) 当前: ' + (st?.url || '?'));
    await sleep(5000);
  }

  if (!login) {
    console.log('TIMEOUT: 超时未检测到登录');
    ws.close();
    process.exit(1);
  }

  console.log('登录成功，账号: ' + login);
  console.log('正在打开 Token 创建页...');

  await send('Page.enable');
  await send('Page.navigate', { url: 'https://github.com/settings/tokens/new?scopes=repo&description=ledger-pwa' });
  await sleep(4000);

  const dump = await ev(`(() => {
    const out = { url: location.href, title: document.title, inputs: [], checks: [], buttons: [], needsSudo: false };
    out.needsSudo = /confirm.*password|sudo/i.test(document.body.innerText || '');
    document.querySelectorAll('input, textarea, select').forEach(el => {
      out.inputs.push({
        tag: el.tagName, type: el.type || '', id: el.id || '', name: el.name || '',
        placeholder: el.placeholder || '', value: (el.value || '').slice(0, 40)
      });
    });
    document.querySelectorAll('input[type=checkbox]').forEach(el => {
      out.checks.push({ id: el.id || '', name: el.name || '', value: el.value || '', checked: el.checked });
    });
    document.querySelectorAll('button, input[type=submit]').forEach(el => {
      const t = (el.textContent || el.value || '').trim().replace(/\\s+/g, ' ');
      if (t) out.buttons.push({ tag: el.tagName, text: t.slice(0, 40), type: el.type || '' });
    });
    out.bodyStart = (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 300);
    return out;
  })()`);

  const outFile = path.join(__dirname, '..', '.gh-token-page.json');
  fs.writeFileSync(outFile, JSON.stringify(dump, null, 2), 'utf8');

  console.log('\n=== Token 页面结构 ===');
  console.log('URL   :', dump.url);
  console.log('标题  :', dump.title);
  console.log('需sudo:', dump.needsSudo);
  console.log('输入框:', JSON.stringify(dump.inputs, null, 1));
  console.log('勾选框数量:', dump.checks.length);
  console.log('  repo 相关:', JSON.stringify(dump.checks.filter(c => /repo/.test(c.value + c.name))));
  console.log('按钮  :', JSON.stringify(dump.buttons.slice(0, 12)));
  console.log('正文  :', dump.bodyStart);

  ws.close();
  process.exit(0);
})().catch(e => { console.log('ERR', e.message); process.exit(3); });
