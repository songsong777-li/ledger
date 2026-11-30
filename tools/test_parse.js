const fs = require('fs');
const vm = require('vm');
const path = require('path');

const code = fs.readFileSync(path.join(__dirname, '..', 'js', 'parse.js'), 'utf8');
const ctx = { console, Date, Math, JSON, String, Number, parseFloat, isNaN, RegExp, Array, Object, Map, Set };
vm.createContext(ctx);
vm.runInContext(code, ctx);

const { parseText, parseBatch, parseBillCSV } = ctx;

const cases = [
  // 微信
  ['【微信支付】你已成功支付25.50元，收款方：美团外卖', 'expense', 2550],
  ['微信支付凭证\n付款金额 ¥38.00\n收款方 星巴克咖啡', 'expense', 3800],
  ['【微信】微信支付收款10.00元（朋友到店）', 'income', 1000],
  ['财付通-滴滴出行 支付成功 ￥23.80', 'expense', 2380],

  // 支付宝
  ['【支付宝】你有一笔支出 45.00 元，商户：天猫超市', 'expense', 4500],
  ['支付宝提醒：你的花呗已成功付款 128.00元', 'expense', 12800],
  ['【支付宝】支付成功 ￥9.90，收款方：瑞幸咖啡', 'expense', 990],
  ['支付宝到账 200.00 元', 'income', 20000],
  ['【支付宝】退款成功 ￥56.00 已退回余额', 'income', 5600],

  // 银行短信
  ['【招商银行】您账户1234于11月30日10:30在星巴克消费人民币38.00元，余额1000.00元', 'expense', 3800],
  ['【工商银行】您尾号6688的卡11月29日14:22支出（消费）人民币256.00元', 'expense', 25600],
  ['【建设银行】您尾号1234账户11月30日09:15收入人民币8,000.00元，余额12,345.67元', 'income', 800000],
  ['【中国银行】您尾号8899信用卡于11-28 20:11消费RMB 1288.00元', 'expense', 128800],
  ['【交通银行】尾号3322账户11月27日18:00存入工资 15,000.00元', 'income', 1500000],
  ['【农业银行】您账户支出水电费 218.50元', 'expense', 21850],
  ['【浦发银行】您尾号7788卡11月26日在京东商城消费人民币 399.00 元', 'expense', 39900],

  // 应被忽略
  ['【招商银行】您的验证码是123456，5分钟内有效', null, null],
  ['【工商银行】尊敬的用户，您可申请最高20万额度，点击链接办理', null, null],
  ['【顺丰速运】您的快递已到菜鸟驿站，取件码8-2-1234', null, null],
];

let pass = 0, fail = 0;
const failed = [];

for (const [text, type, amount] of cases) {
  const r = parseText(text);
  if (type === null) {
    if (!r.ok) { pass++; continue; }
    fail++; failed.push({ text, expect: 'IGNORE', got: `${r.type} ${r.amount}` });
    continue;
  }
  const okType = r.ok && r.type === type;
  const okAmt = r.ok && r.amount === amount;
  if (okType && okAmt) { pass++; }
  else {
    fail++;
    failed.push({ text, expect: `${type} ${amount}`, got: r.ok ? `${r.type} ${r.amount} | ${r.merchant} | ${r.catName}` : `REJECT: ${r.reason}` });
  }
}

console.log(`\n=== 单条解析: ${pass}/${cases.length} 通过, ${fail} 失败 ===`);
failed.forEach(f => {
  console.log(`\n✗ ${f.text.slice(0, 60)}`);
  console.log(`  期望: ${f.expect}`);
  console.log(`  实际: ${f.got}`);
});

// 分类正确性抽查
console.log('\n=== 分类识别抽查 ===');
const catCases = [
  ['【招商银行】您账户1234在星巴克消费人民币38.00元', '餐饮'],
  ['【招商银行】您账户1234在滴滴出行消费人民币23.00元', '交通'],
  ['【招商银行】您账户1234在京东商城消费人民币399.00元', '购物'],
  ['【招商银行】您账户1234在美团外卖消费人民币45.00元', '餐饮'],
  ['【招商银行】您账户1234在携程酒店消费人民币800.00元', '旅行'],
  ['【建设银行】您账户收入工资人民币8000.00元', '工资'],
  ['【招商银行】您账户在中国石化加油消费人民币300.00元', '交通'],
  ['【招商银行】您在万达影城消费人民币60.00元', '娱乐'],
];
let cpass = 0;
for (const [t, exp] of catCases) {
  const r = parseText(t);
  const got = r.ok ? r.catName : '-';
  const ok = got === exp;
  if (ok) cpass++;
  console.log(`${ok ? '✓' : '✗'} ${t.slice(6, 42)} → ${got}${ok ? '' : ' (期望 ' + exp + ')'}`);
}
console.log(`分类: ${cpass}/${catCases.length}`);

// 批量
console.log('\n=== 批量解析 ===');
const batch = `【招商银行】您账户1234于11月30日10:30在星巴克消费人民币38.00元
【支付宝】支付成功 ￥9.90，收款方：瑞幸咖啡
【建设银行】您尾号1234账户11月30日09:15收入人民币8000.00元`;
const bres = parseBatch(batch);
console.log(`识别 ${bres.length} 条:`);
bres.forEach(r => console.log(`  ${r.type} ${r.amount} ${r.merchant} ${r.catName}`));

// 回归：多行单条短信不能丢上下文（曾因按行切分导致商户/分类丢失）
console.log('\n=== 回归：多行单条短信 ===');
const multi = `【微信支付】微信支付凭证
支付成功
金额¥88.80
付款方式：零钱
商户：瑞幸咖啡
时间：2026-11-30 09:15`;
const mres = parseBatch(multi);
console.log(`识别 ${mres.length} 条（应为 1）:`);
mres.forEach(r => console.log(`  ${r.type} ${r.amount} 商户=${r.merchant || '-'} 分类=${r.catName} 置信=${r.confidence}`));
const mok = mres.length === 1 && mres[0].merchant === '瑞幸咖啡' && mres[0].catName === '餐饮';
console.log(`${mok ? '✓' : '✗'} 多行上下文保留`);

// 回归：截图 OCR 文本（排版为「标签一行、值一行」，与短信完全不同）
console.log('\n=== 回归：截图 OCR 文本 ===');
const ocrCases = [
  ['微信账单详情', `微信支付
账单详情
-88.80
瑞幸咖啡(国贸店)
当前状态
支付成功
商品说明
生椰拿铁
支付时间
2026年11月30日 09:15:22
支付方式
招商银行储蓄卡(1234)
商户单号
4200001234202611301234567890`, 8880, '瑞幸咖啡(国贸店)'],
  ['支付宝账单详情', `账单详情
支付成功
-128.50
美团外卖
付款方式
余额宝
创建时间
2026-11-30 12:10:05
订单号
2026113022001234567890123456`, 12850, '美团外卖'],
  ['银行App交易详情', `交易详情
支出
人民币 45.00
交易时间 2026/11/30 12:10
交易商户 全家便利店
卡号 尾号1234
交易类型 消费`, 4500, '全家便利店'],
  ['含优惠的订单', `订单详情
支付成功
商品总价 ¥91.80
优惠 -3.00
实付 ¥88.80
支付时间 2026-11-30 18:22
收款方 星巴克咖啡`, 8880, '星巴克咖啡'],
];
let ocrPass = 0;
for (const [name, t, amt, mer] of ocrCases) {
  const r = parseText(t);
  const ok = r.ok && r.amount === amt && r.merchant === mer && r.type === 'expense';
  if (ok) ocrPass++;
  console.log(`${ok ? '✓' : '✗'} ${name}: ${r.amount / 100} 商户=${r.merchant || '-'} 分类=${r.catName}` +
    (ok ? '' : ` (期望 ${amt / 100} / ${mer})`));
}
console.log(`截图 OCR: ${ocrPass}/${ocrCases.length}`);

// CSV
console.log('\n=== 支付宝 CSV 解析 ===');
const csv = `交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态
2026-11-29 12:33:10,餐饮美食,美团外卖,午餐,支出,32.50,余额宝,交易成功
2026-11-28 09:12:00,交通出行,滴滴出行,快车,支出,18.60,花呗,交易成功
2026-11-27 20:00:00,转账红包,张三,转账,收入,200.00,余额,交易成功
2026-11-26 15:00:00,日用百货,天猫超市,抽纸,支出,89.90,余额宝,交易关闭`;
const cres = parseBillCSV(csv);
console.log(`识别 ${cres.length} 条（应为 3 条，交易关闭被跳过）:`);
cres.forEach(r => console.log(`  ${r.type} ${r.amount} ${r.merchant} ${r.catName}`));
