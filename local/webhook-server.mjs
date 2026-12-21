/**
 * 收款 Webhook 服务 —— 收到钱后自动发卡密（零依赖，Node 18+）
 *
 * 用法：
 *   node local/webhook-server.mjs              # 启动监听（端口 WEBHOOK_PORT，默认 9876）
 *   node local/webhook-server.mjs --selftest   # 本地全流程自测：验签+幂等+金额+发卡密
 *
 * 安全边界：
 *   - 默认无 secret 时拒绝所有真实回调（防误开），但自测用临时 secret
 *   - 三板斧全部通过才发卡密；任何一步失败都记录并拒绝
 *   - 不做任何真实支付、不代管资金、不存储平台账户密钥
 */
import { createServer } from 'node:http';
import crypto from 'node:crypto';
import { env, has, ROOT } from './lib/env.mjs';
import { verifySignature, checkIdempotency, checkAmount, extractTxnId, extractAmount, loadOrders, saveOrders } from './lib/verify.mjs';
import { issueKey, redeemKey, listKeys } from './lib/license.mjs';

const PORT = Number(env('WEBHOOK_PORT', '9876'));
const EXPECTED = Number(env('EXPECTED_PRICE_USD', '19'));
const SECRET = env('PAYMENT_WEBHOOK_SECRET', '');

/** 处理一笔已验签的支付：幂等 → 金额 → 发卡密 */
function processPaid(payload, meta = {}) {
  const txnId = extractTxnId(payload);
  if (!txnId) return { ok: false, status: 400, reason: '缺少交易 ID' };

  // 板斧 2：幂等
  const idem = checkIdempotency(txnId);
  if (!idem.isNew) {
    return { ok: true, status: 200, duplicate: true, reason: '已处理过（幂等返回 200，不重复发货）', keyCode: idem.order.keyCode };
  }

  // 板斧 3：金额
  const paid = extractAmount(payload);
  const amt = checkAmount(paid ?? 0, EXPECTED);
  if (!amt.ok) {
    record(txnId, payload, 'REJECTED_AMOUNT', amt.reason, meta);
    return { ok: false, status: 400, reason: amt.reason };
  }

  // 发卡密
  const key = issueKey({ transactionId: txnId, plan: 'lifetime', note: meta.platform || 'webhook' });
  record(txnId, payload, 'PAID', '已发卡密', meta, key.keyCode);
  return { ok: true, status: 200, reason: '支付确认，已发卡密', keyCode: key.keyCode, txnId };
}

function record(txnId, payload, status, reason, meta = {}, keyCode = null) {
  const ledger = loadOrders();
  ledger.orders.push({
    transactionId: txnId, status, reason, keyCode,
    paid: extractAmount(payload), expected: EXPECTED,
    platform: meta.platform || 'unknown',
    receivedAt: new Date().toISOString(),
    payload: JSON.stringify(payload).slice(0, 500)
  });
  saveOrders(ledger);
}

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj, null, 2));
}

// ---------- HTTP 服务 ----------
function startServer() {
  const server = createServer((req, res) => {
    const url = (req.url || '').split('?')[0];

    if (req.method === 'GET' && url === '/health') {
      return json(res, 200, { ok: true, service: 'automoney-webhook', secretConfigured: Boolean(SECRET), expectedPriceUSD: EXPECTED });
    }
    if (req.method === 'GET' && url === '/orders') {
      return json(res, 200, loadOrders());
    }
    if (req.method === 'GET' && url === '/keys') {
      return json(res, 200, { count: listKeys().length, keys: listKeys() });
    }
    if (req.method === 'POST' && url === '/redeem') {
      let body = '';
      req.on('data', c => body += c);
      req.on('end', () => {
        try {
          const p = JSON.parse(body);
          const r = redeemKey(p.keyCode, p.userId);
          json(res, r.success ? 200 : 400, r);
        } catch { json(res, 400, { success: false, message: '无效 JSON' }); }
      });
      return;
    }
    if (req.method === 'POST' && (url === '/webhook' || url.startsWith('/webhook/'))) {
      const platform = url.split('/')[2] || 'generic';
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        let payload;
        try { payload = JSON.parse(raw); } catch { return json(res, 400, { ok: false, reason: '无效 JSON' }); }

        // 板斧 1：验签（无 secret 时拒绝真实回调，防止误开）
        if (!SECRET) return json(res, 503, { ok: false, reason: '未配置 PAYMENT_WEBHOOK_SECRET，拒绝回调' });
        const sig = req.headers['x-signature'] || req.headers['x-webhook-signature'] || req.headers['stripe-signature'] || '';
        const v = verifySignature(raw, sig, SECRET, { prefix: 'sha256=' });
        if (!v.ok) { record(extractTxnId(payload) || 'unknown', payload, 'REJECTED_SIGNATURE', v.reason, { platform }); return json(res, 401, { ok: false, reason: '签名校验失败：' + v.reason }); }

        const result = processPaid(payload, { platform });
        json(res, result.status, { ok: result.ok, reason: result.reason, keyCode: result.keyCode, duplicate: !!result.duplicate });
      });
      return;
    }
    json(res, 404, { ok: false, reason: 'Not found' });
  });
  server.listen(PORT, () => {
    console.log(`\n  ✓ Webhook 服务已启动：http://localhost:${PORT}`);
    console.log(`    健康检查:   http://localhost:${PORT}/health`);
    console.log(`    订单账本:   http://localhost:${PORT}/orders`);
    console.log(`    回调地址:   http://localhost:${PORT}/webhook/<平台>`);
    console.log(`    期望金额:   $${EXPECTED}`);
    console.log(`    Secret:     ${SECRET ? '已配置' : '未配置（真实回调会被拒绝）'}`);
    console.log('    按 Ctrl+C 停止\n');
  });
  return server;
}

// ---------- 自测：全流程验证 ----------
function selftest() {
  console.log('\n=== Webhook 全流程自测 ===\n');
  const testSecret = 'selftest_secret_12345';
  const payload = { id: 'txn_selftest_' + Date.now(), amount_total: 1900, currency: 'usd', customer_email: 'buyer@example.com' };
  const raw = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', testSecret).update(raw, 'utf8').digest('hex');

  let pass = 0, fail = 0;
  const ok = (c, m) => { if (c) { pass++; console.log('  PASS', m); } else { fail++; console.log('  FAIL', m); } };

  // 1. 签名正确
  ok(verifySignature(raw, 'sha256=' + sig, testSecret, { prefix: 'sha256=' }).ok, '正确签名通过校验');
  // 2. 错误签名被拒
  ok(!verifySignature(raw, 'sha256=' + '0'.repeat(64), testSecret, { prefix: 'sha256=' }).ok, '错误签名被拒绝');
  // 3. 篡改 body 被拒
  ok(!verifySignature(raw + 'x', 'sha256=' + sig, testSecret, { prefix: 'sha256=' }).ok, '篡改 body 被拒绝');
  // 4. 金额校验
  ok(checkAmount(19, 19).ok, '金额相符通过');
  ok(!checkAmount(0.01, 19).ok, '0.01 元被拒绝（防薅羊毛）');
  ok(checkAmount(1900 / 100, 19).ok, '分转元后金额相符');
  // 5. 发卡密 + 幂等
  const r1 = processPaid(payload, { platform: 'selftest' });
  ok(r1.ok && r1.keyCode, '首次支付发卡密');
  const r2 = processPaid(payload, { platform: 'selftest' });
  ok(r2.duplicate && r2.keyCode === r1.keyCode, '重复回调幂等（不重复发卡密）');
  // 6. 核销
  const redeemed = redeemKey(r1.keyCode, 'selftest-user');
  ok(redeemed.success, '卡密核销成功');
  ok(!redeemKey(r1.keyCode, 'another-user').success, '二次核销被拒绝（防双花）');

  console.log(`\n  结果：${pass} 通过，${fail} 失败`);
  console.log(`  样例卡密：${r1.keyCode}（已核销，仅演示）\n`);
  process.exit(fail > 0 ? 1 : 0);
}

if (process.argv.includes('--selftest')) selftest();
else {
  const server = startServer();
  process.on('SIGINT', () => { server.close(); process.exit(0); });
}
