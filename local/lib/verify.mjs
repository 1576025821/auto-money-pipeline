/**
 * Webhook 安全三板斧 —— 零依赖，Node 18+（crypto.timingSafeEqual）
 * 1. HMAC-SHA256 签名校验（恒定时间比对，防时序攻击）
 * 2. transaction_id 幂等去重（防平台重发 3~5 次重复发货）
 * 3. 实付金额校验（防 0.01 元解锁万元权益）
 */
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './env.mjs';

const ORDERS_PATH = join(ROOT, 'out', 'orders.json');

/**
 * 校验 HMAC-SHA256 签名。
 * @param {string} rawBody 原始请求体字符串（必须是未经 JSON.parse 的原始字节）
 * @param {string} signature 平台签名（header 值）
 * @param {string} secret Webhook secret
 * @param {object} opts { prefix: 签名前缀如 'sha256=', enc: 'hex'|'base64', algorithm }
 */
export function verifySignature(rawBody, signature, secret, opts = {}) {
  if (!rawBody || !signature || !secret) return { ok: false, reason: '缺少 body/签名/密钥' };
  const { prefix = '', enc = 'hex', algorithm = 'sha256' } = opts;
  let sig = String(signature);
  if (prefix && sig.startsWith(prefix)) sig = sig.slice(prefix.length);
  // 兼容带时间戳的签名：t=...,v1=...（Lemon Squeezy 用 sha256=hex；Stripe 用 t=,v1=）
  const v1 = sig.match(/v1=([0-9a-fA-F]+)/);
  if (v1) sig = v1[1];

  const digest = crypto.createHmac(algorithm, secret).update(rawBody, 'utf8').digest(enc);
  const a = Buffer.from(String(digest), 'utf8');
  const b = Buffer.from(String(sig), 'utf8');
  if (a.length !== b.length) return { ok: false, reason: '签名长度不符' };
  try {
    return crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, reason: '签名不匹配' };
  } catch { return { ok: false, reason: '签名比对异常' }; }
}

/** 读取订单账本 */
export function loadOrders() {
  try { return JSON.parse(readFileSync(ORDERS_PATH, 'utf8')); } catch { return { orders: [] }; }
}
/** 保存订单账本 */
export function saveOrders(data) {
  writeFileSync(ORDERS_PATH, JSON.stringify(data, null, 2), 'utf8');
}

/**
 * 幂等检查：transaction_id 是否已处理。
 * @returns {{isNew:boolean, order?:object}}
 */
export function checkIdempotency(transactionId) {
  const ledger = loadOrders();
  const found = ledger.orders.find(o => o.transactionId === transactionId);
  return found ? { isNew: false, order: found } : { isNew: true };
}

/**
 * 金额校验：实付 >= 期望（汇率换算由调用方按平台处理，这里做容差比较）。
 * @param {number} paid 实付金额
 * @param {number} expected 期望金额
 * @param {number} tolerance 容差（默认 0.01，覆盖四舍五入）
 */
export function checkAmount(paid, expected, tolerance = 0.01) {
  const p = Number(paid), e = Number(expected);
  if (!Number.isFinite(p) || !Number.isFinite(e)) return { ok: false, reason: '金额不是有效数字' };
  if (p <= 0) return { ok: false, reason: '实付金额必须 > 0' };
  if (p + tolerance < e) return { ok: false, reason: `实付 $${p} < 期望 $${e}` };
  return { ok: true };
}

/** 从 payload 里鲁棒地提取交易 ID（兼容多平台字段） */
export function extractTxnId(payload) {
  return payload.transaction_id || payload.id || payload.payment_intent ||
    payload.data?.id || payload.data?.attributes?.transaction_id ||
    payload.session_id || payload.order_id || null;
}
/** 从 payload 里鲁棒地提取金额（兼容多平台字段） */
export function extractAmount(payload) {
  const a = payload.amount_total ?? payload.total_amount ?? payload.amount ??
    payload.data?.attributes?.total ?? payload.data?.attributes?.subtotal ??
    payload.order?.total_amount ?? null;
  if (a === null || a === undefined) return null;
  // Lemon Squeezy / Stripe 金额常以"分"为单位
  const currency = (payload.currency || payload.data?.attributes?.currency || 'usd').toLowerCase();
  const num = Number(a);
  return /^(usd|eur|cny|gbp)$/.test(currency) && num > 1000 ? num / 100 : num;
}
