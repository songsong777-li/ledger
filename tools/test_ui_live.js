/**
 * 线上 UI 交互测试：走真实点击路径（不是直接调数据层）
 * 用法: node tools/test_ui_live.js [url]
 */
const { spawn } = require('child_process');
const http = require('http');

const TARGET = process.argv[2] || 'https://songsong777-li.github.io/ledger/';
const PORT = 9336;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function httpJson(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${PORT}${path}`, res => {
      let d = '';
      res.on('data', c => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅', name, detail || ''); }
  else { fail++; console.log('  ❌', name, detail || ''); }
}

(async () => {
  const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=' + require('os').tmpdir() + '/uilive-' + Date.now(),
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
  await new Promise(r => ws.addEventListener('open', r));

  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
    return r?.result?.value;
  };

  const goto = async (url) => {
    await send('Page.navigate', { url });
    await sleep(2600);
  };

  await send('Page.enable');
  await goto(TARGET);
  console.log(`\n目标: ${TARGET}`);

  // ---------- 1. 点 ＋ 记一笔 32.50 ----------
  console.log('\n=== 1. 真实点击记账 ===');
  const opened = await evaluate(`(() => {
    document.querySelector('#btnAdd').click();
    return new Promise(r => setTimeout(() => r({
      sheet: document.querySelector('#sheetEditor').classList.contains('show'),
      keyCount: document.querySelectorAll('#edKeypad button').length,
      catCount: document.querySelectorAll('#edCats button').length
    }), 500));
  })()`);
  check('记一笔面板打开', opened.sheet);
  check('数字键盘有 14 个键', opened.keyCount === 14, `(${opened.keyCount})`);
  check('分类可选', opened.catCount > 0, `(${opened.catCount} 个)`);

  const typed = await evaluate(`(() => {
    const tap = k => document.querySelector('#edKeypad [data-k="' + k + '"]').click();
    ['3','2','.','5','0'].forEach(tap);
    document.querySelector('#edCats button').click();
    document.querySelector('#edMerchant').value = '测试商户';
    return document.querySelector('#edAmountText').textContent;
  })()`);
  check('键盘输入回显正确', typed === '32.50', `(显示 ${typed})`);

  await evaluate(`document.querySelector('#edKeypad [data-k="ok"]').click()`);
  await sleep(1200);
  const afterSave = await evaluate(`({
    list: document.querySelector('#homeList').innerText,
    sheetOn: document.querySelector('#sheetEditor').classList.contains('show')
  })`);
  check('保存后面板关闭', !afterSave.sheetOn);
  check('列表出现 32.50', afterSave.list.includes('32.50'));
  check('列表出现商户名', afterSave.list.includes('测试商户'));

  // ---------- 2. 刷新后数据仍在 ----------
  console.log('\n=== 2. 刷新持久化 ===');
  await goto(TARGET);
  const afterReload = await evaluate(`document.querySelector('#homeList').innerText`);
  check('刷新后记录仍在', afterReload.includes('32.50') && afterReload.includes('测试商户'));

  // ---------- 3. 粘贴短信识别 ----------
  console.log('\n=== 3. 粘贴短信识别 ===');
  const sms = [
    '【微信支付】微信支付凭证',
    '支付成功',
    '金额¥88.80',
    '付款方式：零钱',
    '商户：瑞幸咖啡',
    '时间：2026-11-30 09:15',
  ].join('\n');
  const parsed = await evaluate(`(() => {
    document.querySelector('#dailyPaste').click();
    return new Promise(r => setTimeout(() => {
      const ta = document.querySelector('#psInput');
      ta.value = ${JSON.stringify(sms)};
      document.querySelector('#psParse').click();
      setTimeout(() => r(document.querySelector('#psResult').innerText), 1200);
    }, 600));
  })()`);
  check('识别出金额 88.80', /88\.80/.test(parsed), `| ${parsed.replace(/\s+/g, ' ').slice(0, 60)}`);
  check('识别出商户', /瑞幸/.test(parsed));
  check('识别为支出（负数）', /-88\.80/.test(parsed));
  check('自动归类为餐饮', /餐饮/.test(parsed));

  // ---------- 3b. 粘贴「截屏 OCR 文字」识别 ----------
  console.log('\n=== 3b. 截屏文字识别 ===');
  const ocr = [
    '微信支付',
    '账单详情',
    '-46.00',
    '盒马鲜生(望京店)',
    '当前状态',
    '支付成功',
    '商品说明',
    '水果蔬菜',
    '支付时间',
    '2026年11月30日 19:20:11',
    '支付方式',
    '招商银行储蓄卡(1234)',
    '商户单号',
    '4200001234202611309876543210',
  ].join('\n');
  const ocrParsed = await evaluate(`(() => {
    document.querySelector('#psInput').value = ${JSON.stringify(ocr)};
    document.querySelector('#psParse').click();
    return new Promise(r => setTimeout(() => r(document.querySelector('#psResult').innerText), 1200));
  })()`);
  check('截屏金额 46.00', /46\.00/.test(ocrParsed), `| ${ocrParsed.replace(/\s+/g, ' ').slice(0, 70)}`);
  check('截屏商户取到店名而非「单号」', /盒马鲜生/.test(ocrParsed) && !/单号/.test(ocrParsed));
  check('截屏识别为支出', /-46\.00/.test(ocrParsed));

  // ---------- 4. 统计/预算页可切换 ----------
  console.log('\n=== 4. 页面切换 ===');
  const pages = await evaluate(`(() => {
    const out = {};
    const tabs = document.querySelectorAll('.tabbar button, [data-tab]');
    const names = ['home','stats','budget','mine'];
    names.forEach(n => {
      const b = document.querySelector('[data-tab="' + n + '"]');
      if (b) b.click();
    });
    return { tabBtns: tabs.length };
  })()`);
  check('底部 Tab 完整', pages.tabBtns >= 4, `(${pages.tabBtns})`);

  const statsText = await evaluate(`(() => {
    const b = document.querySelector('[data-tab="stats"]');
    if (b) b.click();
    return new Promise(r => setTimeout(() => r(document.querySelector('#page-stats').innerText.slice(0, 120)), 800));
  })()`);
  check('统计页有内容', statsText.length > 10, `| ${statsText.replace(/\s+/g, ' ').slice(0, 50)}`);

  console.log('\n=========================================');
  console.log(`  通过 ${pass} 项，失败 ${fail} 项`);
  console.log('=========================================');

  ws.close();
  chrome.kill();
  process.exit(fail ? 1 : 0);
})().catch(err => {
  console.error('异常:', err.message);
  process.exit(1);
});
