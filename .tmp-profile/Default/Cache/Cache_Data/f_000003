/* ==========================================================
 * parse.js — 支付短信 / 通知文本解析引擎
 * 支持：微信支付、支付宝、各大银行短信、云闪付、通用格式
 * 输出统一结构，供快捷指令与粘贴入账共用
 * ========================================================== */

/* ---------- 内置商户关键词 → 分类 映射 ---------- */
const CAT_KEYWORDS = [
  ['餐饮', ['餐', '饭', '食', '菜', '粉', '面馆', '粥', '烧烤', '火锅', '麻辣烫', '快餐', '麦当劳', '肯德基', 'KFC', '星巴克', '瑞幸', '喜茶', '蜜雪', '茶百道', '古茗', '霸王茶姬', '外卖', '饿了么', '美团外卖', '美团', '咖啡', '奶茶', '烘焙', '面包', '食堂', '沙县', '兰州拉面', '小吃', '便利蜂', '罗森', '全家', '7-11', '711', '食品', '餐厅', '饭店', '酒楼', '自助餐', '早点', '早餐', '午餐', '晚餐']],
  ['交通', ['地铁', '公交', '打车', '滴滴', '高德', '出租车', '网约车', '铁路', '12306', '高铁', '动车', '航空', '机场', '机票', '加油', '中石化', '中石油', '壳牌', '停车', '共享单车', '哈啰', '青桔', '美团单车', '高速', 'ETC', '过路费', '车费', '交通']],
  ['购物', ['淘宝', '天猫', '京东', '拼多多', '唯品会', '苏宁', '超市', '商场', '百货', '沃尔玛', '家乐福', '永辉', '大润发', '华润万家', '屈臣氏', '优衣库', '无印良品', 'MUJI', '名创优品', '专卖', '旗舰店', '购物', '网购', '商城', '易购', '服饰', '鞋', '箱包', '数码', '小米', '华为', '苹果']],
  ['居家', ['宜家', 'IKEA', '家居', '家具', '家电', '五金', '日用', '日用品', '清洁', '洗衣', '维修', '装修', '建材', '床品', '收纳']],
  ['娱乐', ['电影', '影院', '影城', 'KTV', '游戏', 'Steam', '腾讯视频', '爱奇艺', '优酷', '哔哩', 'B站', '网易云', 'QQ音乐', '酷狗', '会员', '健身', '球馆', '剧本杀', '密室', '展览', '演出', '门票预订', '网吧', '桌游']],
  ['医疗', ['医院', '药房', '药店', '诊所', '体检', '挂号', '医疗', '口腔', '牙科', '眼科', '中医', '门诊', '卫生', '医药', '大药房']],
  ['教育', ['学费', '培训', '课程', '书店', '图书', '教育', '考试', '网课', '得到', '樊登', '知识付费', '教材', '文具', '学校', '驾校']],
  ['通讯', ['话费', '流量', '联通', '移动通信', '中国电信', '宽带', '手机充值', '通信']],
  ['人情', ['红包', '礼金', '随礼', '份子', '礼品', '鲜花']],
  ['房租', ['房租', '租金', '物业', '中介', '房屋', '租赁']],
  ['水电', ['电费', '水费', '燃气', '天然气', '供暖', '取暖', '物业费', '国家电网', '供电', '供水', '燃气费']],
  ['旅行', ['酒店', '宾馆', '民宿', 'Airbnb', '携程', '去哪儿', '飞猪', '同程', '景区', '旅游', '度假', '旅行', '青旅', '客栈']],
  ['宠物', ['宠物', '猫粮', '狗粮', '兽医', '宠物医院', '萌宠', '猫砂']],
  ['工资', ['工资', '薪资', '代发', '劳务费', '薪水']],
  ['奖金', ['奖金', '绩效', '提成', '年终奖', '奖励']],
  ['理财', ['利息', '分红', '理财', '基金', '股票', '收益', '余额宝', '定期', '国债']],
  ['红包', ['红包', '转账收款', '收钱', '微信红包']],
  ['报销', ['报销', '退款', '退货', '返现', '返还']],
  ['兼职', ['兼职', '外快', '稿费', '副业', '接单']],
];

/** 关键词 → 分类名（返回 null 表示看不出） */
function guessCatName(text) {
  if (!text) return null;
  const t = String(text).toUpperCase();
  let best = null;
  for (const [cat, words] of CAT_KEYWORDS) {
    for (const w of words) {
      if (t.includes(w.toUpperCase())) {
        // 关键词越长越可信
        const score = w.length;
        if (!best || score > best.score) best = { cat, score };
      }
    }
  }
  return best ? best.cat : null;
}

/* ---------- 渠道识别 ---------- */
const CHANNEL_RULES = [
  { re: /微信|财付通|tenpay|WeChat/i, name: '微信', accId: 'acc_wechat' },
  { re: /支付宝|alipay|花呗|余额宝|蚂蚁/i, name: '支付宝', accId: 'acc_alipay' },
  { re: /云闪付|银联/i, name: '云闪付', accId: 'acc_bank' },
  { re: /招商银行|工商银行|建设银行|农业银行|中国银行|交通银行|邮储|民生银行|兴业银行|浦发|中信银行|光大银行|平安银行|华夏银行|广发银行|北京银行|上海银行|宁波银行|江苏银行|信用卡|储蓄卡|借记卡|尾号|账户/, name: '银行卡', accId: 'acc_bank' },
];

function detectChannel(text) {
  for (const r of CHANNEL_RULES) if (r.re.test(text)) return r;
  return null;
}

/* ---------- 收支方向 ---------- */
// 强收入信号（"收款方"这种是支出句的组成部分，需排除）
const STRONG_INCOME = /(收款(?!方)|到账|入账|存入|转入|收入|收到|退还|退款|退货|返现|汇入|已收钱|收钱|工资|薪|奖金|分红|收益|报销|利息)/;
// 强支出信号
const STRONG_EXPENSE = /(消费|支出|付款|扣款|扣除|划扣|取现|转出|缴费|还款|购买|支付成功|已支付|支付了|成功支付|付款成功|消费成功|交易金额|消费金额|支付金额)/;
const NOISE_WORDS = /(验证码|校验码|动态码|动态密码|登录码|注册码|激活码|额度提升|贷款|办卡|点击链接|退订|TD|回复|中奖|优惠券|活动|推广|广告|积分兑换)/;

/** 渠道品牌名里含"支付"，判断收支方向前必须先剥掉，否则"支付宝到账"会被当成支出 */
function stripChannel(text) {
  return text.replace(/微信支付|支付宝|财付通|云闪付|银联|微信/g, '');
}

/* ---------- 金额提取 ---------- */
/**
 * 返回 { value: 分, raw }
 * 截图里常同时出现「原价 / 优惠 / 实付」三个金额，所以要按可信度排序：
 * 先认「实付/支付金额」这类明确标签，再认货币符号，最后才兜底任意小数。
 */
function extractAmount(text) {
  const pats = [
    // 1) 最可信：明确标了"实付/支付金额/扣款金额"的
    /(?:实付|实际支付|实际付款|支付金额|付款金额|扣款金额|消费金额|交易金额)\s*[:：]?\s*(?:人民币|RMB|CNY|￥|¥)?\s*([0-9][0-9,]*\.?[0-9]{0,2})/i,
    // 2) 次可信：订单金额/应付/合计（截图里通常就是本笔金额）
    /(?:订单金额|应付金额|应付|实收|合计|总计|金额)\s*[:：]?\s*(?:人民币|RMB|CNY|￥|¥)?\s*([0-9][0-9,]*\.?[0-9]{0,2})/i,
    // 3) 带货币符号（¥88.80 / 人民币45.00）
    /(?:人民币|RMB|CNY|￥|¥)\s*([0-9][0-9,]*\.?[0-9]{0,2})/i,
    /([0-9][0-9,]*\.[0-9]{2})\s*元/,
    /([0-9][0-9,]*)\s*元(?:整)?/,
    // 4) 动作词后面跟的数字（"消费45.00"、"到账12000"）
    /(?:支出|消费|付款|支付|扣款|收入|存入|转入|到账)\s*[:：]?\s*(?:人民币)?\s*([0-9][0-9,]*\.?[0-9]{0,2})/,
    // 5) 兜底
    /([0-9][0-9,]*\.[0-9]{2})/,
    /([0-9][0-9,]*)\s*块/,
  ];
  for (const p of pats) {
    const m = text.match(p);
    if (m && m[1]) {
      const num = parseFloat(m[1].replace(/,/g, ''));
      if (!isNaN(num) && num > 0 && num < 100000000) {
        return { value: Math.round(num * 100), raw: m[0].trim() };
      }
    }
  }
  return null;
}

/* ---------- 商户提取 ---------- */
/**
 * 商户标签（截图 OCR 里常常是"标签一行、值一行"，短信里是"标签：值"）
 * 注意：这些必须是"恰好等于标签"才算，避免把"商户单号"当成"商户"。
 */
const MERCHANT_LABELS = new Set([
  '商户', '商户名称', '商户全称', '商户简称', '商户名', '交易商户', '特约商户', '收款商户',
  '商家', '商家名称', '店铺', '店铺名称', '门店', '门店名称', '收款方', '收款方名称',
  '收款人', '对方', '对方户名', '对方名称', '交易对方', '付款方',
]);

/** 这些是标签本身或界面文字，永远不能当商户名 */
const MERCHANT_STOP = /^(单号|编号|商户单号|商户订单号|订单号|名称|全称|简称|备注|状态|当前状态|时间|日期|类型|交易类型|卡号|账号|尾号|方式|支付方式|付款方式|收款方备注|服务|详情|账单详情|交易详情|说明|商品说明|商品名称|金额|人民币|元|支付成功|交易成功|消费成功|付款成功|扫码支付|零钱|余额宝|更多|返回|完成|确定|取消|复制|标签|分类|对该订单有疑问|联系商家|账单服务|查看|全部|今天|昨天)$/;

function cleanMerchant(s) {
  let t = String(s || '').replace(/^[：:\s　]+|[：:\s　]+$/g, '').trim();
  // 只剥「成对」的括号，避免 "瑞幸咖啡(国贸店)" 被削成 "瑞幸咖啡(国贸店"
  const pairs = [['（', '）'], ['(', ')'], ['【', '】'], ['[', ']'], ['《', '》']];
  let changed = true;
  while (changed) {
    changed = false;
    for (const [o, c] of pairs) {
      if (t.length > 2 && t.startsWith(o) && t.endsWith(c)) {
        t = t.slice(1, -1).trim();
        changed = true;
      }
    }
  }
  return t;
}

function validMerchant(s) {
  const t = cleanMerchant(s);
  if (t.length < 2 || t.length > 26) return false;
  if (/[¥￥$]|RMB|CNY/i.test(t)) return false;                        // 带货币符号的是金额
  if (/^[\d\s.,:：\-+/年月日号时分秒()（）]+$/.test(t)) return false;  // 纯数字/时间/编号
  if (/^[-+]?\d/.test(t)) return false;                               // 以数字开头，多为编号/金额
  if (MERCHANT_STOP.test(t)) return false;
  if (/^(您|你的|您的|支付|收款|付款)$/.test(t)) return false;
  // 数字占比过高（订单号、卡号、时间戳）
  const digits = (t.match(/\d/g) || []).length;
  if (digits && digits / t.length > 0.3) return false;
  return true;
}

/** 多个候选里挑最像商户的：优先能一眼定分类的（瑞幸/美团/全家…） */
function pickMerchant(cands) {
  const list = [];
  for (const c of cands) {
    const t = cleanMerchant(c);
    if (validMerchant(t) && !list.includes(t)) list.push(t);
  }
  if (!list.length) return '';
  return list.find(s => guessCatName(s)) || list[0];
}

/**
 * 商户提取，按可信度分五级，命中即返回：
 * 1. 标签独占一行，值在下一行（截图 OCR 最常见）
 * 2. 标签和值在同一行（短信"商户：XX"、部分 App"交易商户 全家便利店"）
 * 3. 紧挨金额的上一行/下一行（微信/支付宝账单详情的大标题）
 * 4. 旧有的语义句式（"在XX消费"、"向XX付款"）
 * 5. 命中分类关键词的那一行（兜底）
 */
function extractMerchant(raw) {
  const text = String(raw || '');
  const lines = text.split(/\n/).map(s => s.trim()).filter(Boolean);
  const flat = lines.join(' ');

  // 1) 标签一行、值一行
  const stage1 = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (MERCHANT_LABELS.has(lines[i].replace(/[:：]\s*$/, ''))) stage1.push(lines[i + 1]);
  }
  let hit = pickMerchant(stage1);
  if (hit) return hit;

  // 2) 标签 + 同行的值
  const stage2 = [];
  for (const lb of MERCHANT_LABELS) {
    const re = new RegExp(lb + '\\s*[:：]?\\s*([^\\s,，。；;：:、]{2,26})', 'g');
    let m;
    while ((m = re.exec(flat))) {
      stage2.push(m[1]);
      if (stage2.length > 12) break;
    }
  }
  hit = pickMerchant(stage2);
  if (hit) return hit;

  // 3) 紧挨金额的那一行（账单详情页：金额下面/上面就是商户大标题）
  const isAmtLine = l => /^(?:[-+]?\s*(?:¥|￥|RMB|CNY)?\s*[\d,]+(?:\.\d{1,2})?\s*元?)$/i.test(l.replace(/\s+/g, ''));
  const ai = lines.findIndex(isAmtLine);
  if (ai >= 0) {
    hit = pickMerchant([lines[ai + 1]]) || '';
    if (!hit) hit = pickMerchant([lines[ai - 1]]) || '';
    if (hit) return hit;
  }

  // 4) 语义句式
  const stage4 = [
    /(?:在|于)\s*([^\s,，。；;：:、（）()【】\[\]]{2,24}?)\s*(?:消费|支付|付款|扣款|刷卡|交易)/,
    /([^\s,，。；;：:、（）()【】\[\]]{2,24}?)\s*(?:消费|收款)/,
    /(?:商户全称|商户简称)[:：]\s*([^\s,，。；;]{2,24})/,
  ];
  const stage4c = [];
  for (const p of stage4) {
    const m = flat.match(p);
    if (m && m[1]) stage4c.push(m[1].replace(/^(您|你的|您的)/, ''));
  }
  hit = pickMerchant(stage4c);
  if (hit) return hit;

  // 5) 兜底：命中分类关键词的那一行
  const stage5 = lines.filter(l => l.length <= 26 && !/[:：]/.test(l) && guessCatName(l));
  return pickMerchant(stage5);
}

/* ---------- 时间提取 ---------- */
function extractTime(text) {
  const now = new Date();
  // 2026年11月30日 10:30 / 11月30日 10:30 / 11-30 10:30 / 11/30 10:30
  let m = text.match(/(\d{4})\s*[-年\/.]\s*(\d{1,2})\s*[-月\/.]\s*(\d{1,2})\s*日?\s*(\d{1,2})[:：时](\d{1,2})/);
  if (m) {
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  }
  m = text.match(/(\d{1,2})\s*[-月\/.]\s*(\d{1,2})\s*日?\s*(\d{1,2})[:：时](\d{1,2})/);
  if (m) {
    const d = new Date(now.getFullYear(), +m[1] - 1, +m[2], +m[3], +m[4]);
    // 未来时间说明是去年的
    if (d.getTime() > now.getTime() + 86400000) d.setFullYear(d.getFullYear() - 1);
    return d.getTime();
  }
  m = text.match(/(\d{1,2})[:：](\d{2})(?::\d{2})?/);
  if (m && +m[1] < 24) {
    const d = new Date(now);
    d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() > now.getTime() + 3600000) d.setDate(d.getDate() - 1);
    return d.getTime();
  }
  return now.getTime();
}

/* ---------- 主解析 ---------- */

/**
 * 解析一段文本为一条账目
 * @returns {ok, type, amount, merchant, catName, channel, accId, ts, confidence, reason}
 */
function parseText(raw) {
  const rawText = String(raw || '');
  const text = rawText.replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, reason: '空文本' };
  if (text.length < 4) return { ok: false, reason: '文本太短' };

  if (NOISE_WORDS.test(text) && !/(消费|支出|支付成功|付款成功|交易成功|已扣款)/.test(text)) {
    return { ok: false, reason: '疑似通知/营销短信，已忽略' };
  }

  const amt = extractAmount(text);
  if (!amt) return { ok: false, reason: '未识别到金额' };

  const hasIncome = STRONG_INCOME.test(stripChannel(text));
  const hasExpense = STRONG_EXPENSE.test(stripChannel(text));
  let type = 'expense';
  if (hasIncome && !hasExpense) type = 'income';
  else if (hasIncome && hasExpense) {
    // 退款/退货/收款类一律按收入处理
    if (/退款|退货|返还|返现|已收钱|收款(?!方)/.test(stripChannel(text))) type = 'income';
    else {
      const iIdx = stripChannel(text).search(STRONG_INCOME);
      const eIdx = stripChannel(text).search(STRONG_EXPENSE);
      type = iIdx < eIdx ? 'income' : 'expense';
    }
  }

  const channel = detectChannel(text);
  const merchant = extractMerchant(rawText);   // 传原文：截图排版靠换行定位商户
  const ts = extractTime(text);

  // 分类：优先商户关键词，其次全文关键词
  let catName = guessCatName(merchant) || guessCatName(text);

  // 收入校正：工资/退款等
  if (type === 'income' && !catName) catName = '其他';
  if (type === 'expense' && !catName) catName = '其他';

  let confidence = 0.5;
  if (/消费|支出|支付成功|付款成功|扣款|入账|存入|到账/.test(text)) confidence += 0.25;
  if (channel) confidence += 0.1;
  if (merchant) confidence += 0.1;
  if (catName && catName !== '其他') confidence += 0.05;
  confidence = Math.min(0.98, confidence);

  return {
    ok: true,
    type,
    amount: amt.value,
    merchant,
    catName,
    channel: channel?.name || '',
    accId: channel?.accId || 'acc_wechat',
    ts,
    confidence,
    raw: text,
  };
}

/**
 * 批量解析：一段文本可能含多条短信/通知（每行一条）
 */
function parseBatch(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];

  // 一条短信常常是多行的（渠道/动作/金额/商户/时间各占一行），
  // 所以不能按行切分——那样会把「金额」和「商户」拆到不同记录里，导致商户、
  // 渠道、分类全部丢失（只剩一个光秃秃的金额）。
  // 正确做法：按「消息边界」切分。
  const isHeader = l => /^【[^】]{2,20}】/.test(l);

  // 1) 空行通常就是多条消息的分隔
  const blocks = text.split(/\n\s*\n+/).map(s => s.trim()).filter(Boolean);

  // 2) 块内再按「【XX】」开头的行切出独立消息，其余行归属当前消息
  const messages = [];
  for (const block of blocks) {
    const lines = block.split('\n').map(s => s.trim()).filter(Boolean);
    let cur = '';
    for (const line of lines) {
      if (isHeader(line) && cur) { messages.push(cur); cur = line; }
      else { cur = cur ? `${cur}\n${line}` : line; }
    }
    if (cur) messages.push(cur);
  }

  // 3) 逐条解析（每条都带着完整上下文）
  const out = [];
  for (const m of (messages.length ? messages : [text])) {
    const r = parseText(m);
    if (r.ok) out.push(r);
  }

  // 4) 兜底：一条都没认出来时，把整段当成一条再试
  if (!out.length) {
    const r = parseText(text);
    if (r.ok) out.push(r);
  }
  return out;
}

/* ---------- 账单 CSV 解析（支付宝 / 微信导出） ---------- */

/** 简单 CSV 行解析，支持引号包裹 */
function splitCSVLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++; }
      else q = !q;
    } else if ((ch === ',' || ch === '\t') && !q) {
      out.push(cur.trim()); cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/**
 * 解析账单 CSV，自动识别表头列
 * 支持支付宝（交易创建时间/交易对方/金额/收/支/商品说明）
 * 支持微信（交易时间/交易类型/交易对方/金额(元)/收/支/商品）
 */
function parseBillCSV(text) {
  const lines = String(text).split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return [];

  // 找到表头行
  let headIdx = -1, header = null;
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const cols = splitCSVLine(lines[i]);
    const joined = cols.join(',');
    if (/金额/.test(joined) && /(交易时间|交易创建时间|时间)/.test(joined)) {
      headIdx = i; header = cols; break;
    }
  }
  if (headIdx < 0) return [];

  const find = (res) => header.findIndex(h => res.test(h));
  const iTime = find(/交易时间|交易创建时间|时间/);
  const iAmt = find(/金额/);
  const iDir = find(/收\/支|收支|收或支/);
  const iParty = find(/交易对方|对方|商户/);
  const iDesc = find(/商品|说明|备注/);
  const iType = find(/交易类型|类型/);
  const iStatus = find(/状态/);

  const out = [];
  for (let i = headIdx + 1; i < lines.length; i++) {
    const cols = splitCSVLine(lines[i]);
    if (cols.length < 3) continue;
    if (iStatus >= 0 && cols[iStatus] && !/成功|已收钱|已转账|交易成功/.test(cols[iStatus])) continue;

    const amtStr = (cols[iAmt] || '').replace(/[^\d.\-]/g, '');
    const amount = parseFloat(amtStr);
    if (!amount || amount <= 0) continue;

    const dir = (cols[iDir] || '').trim();
    let type = 'expense';
    if (/收入|收|已收入/.test(dir) && !/支出|支/.test(dir)) type = 'income';

    const party = (cols[iParty] || '').trim();
    const desc = (cols[iDesc] || '').trim();
    const tStr = (cols[iTime] || '').trim();
    let ts = Date.now();
    const dm = tStr.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?\s*(\d{1,2})?[:：]?(\d{1,2})?/);
    if (dm) ts = new Date(+dm[1], +dm[2] - 1, +dm[3], +(dm[4] || 0), +(dm[5] || 0)).getTime();

    const catName = guessCatName(party + ' ' + desc) || '其他';
    out.push({
      ok: true, type, amount: Math.round(amount * 100),
      merchant: party || desc, catName, ts,
      channel: /微信|财付通/.test(text.slice(0, 500)) ? '微信' : (/支付宝/.test(text.slice(0, 500)) ? '支付宝' : ''),
      accId: /微信|财付通/.test(text.slice(0, 500)) ? 'acc_wechat' : 'acc_alipay',
      confidence: 0.95,
      raw: cols.join(' | '),
    });
  }
  return out;
}

/** 统一入口：自动判断 CSV 还是纯文本 */
function parseAnything(text) {
  const s = String(text || '');
  if (/金额/.test(s) && /,|,/.test(s) && /(交易时间|交易创建时间)/.test(s)) {
    const csv = parseBillCSV(s);
    if (csv.length) return csv;
  }
  return parseBatch(s);
}
