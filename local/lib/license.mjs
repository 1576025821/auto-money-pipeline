/**
 * 卡密（License Key）生成与核销 —— 零依赖
 * 支付与业务解耦：收到钱 → 发一个卡密 → 用户凭卡密激活，不依赖收款平台可用性。
 */
import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './env.mjs';

const KEYS_PATH = join(ROOT, 'out', 'license-keys.json');

function load() {
  try { return JSON.parse(readFileSync(KEYS_PATH, 'utf8')); } catch { return { keys: [] }; }
}
function save(d) { writeFileSync(KEYS_PATH, JSON.stringify(d, null, 2), 'utf8'); }

/** 生成卡密：ABCD-EFGH-IJKL-MNOP（去掉易混淆字符） */
export function generateKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(16);
  const seg = (i) => Array.from(bytes.slice(i * 4, i * 4 + 4))
    .map(b => alphabet[b % alphabet.length]).join('');
  return [0, 1, 2, 3].map(seg).join('-');
}

/**
 * 发放卡密（付款成功后调用）。同 transactionId 只发一次（幂等由调用方保证）。
 */
export function issueKey({ transactionId, plan = 'lifetime', durationDays = 99999, note = '' } = {}) {
  const db = load();
  const keyCode = generateKey();
  const record = {
    keyCode, plan, durationDays, transactionId: transactionId || null,
    isRedeemed: false, redeemedBy: null, redeemedAt: null,
    issuedAt: new Date().toISOString(), note
  };
  db.keys.push(record);
  save(db);
  return record;
}

/**
 * 核销卡密（用户激活时调用）。原子性：读改写一次性完成，防并发双花。
 */
export function redeemKey(keyCode, userId) {
  const db = load();
  const rec = db.keys.find(k => k.keyCode === keyCode);
  if (!rec) return { success: false, message: '卡密无效' };
  if (rec.isRedeemed) return { success: false, message: '卡密已被使用' };
  rec.isRedeemed = true;
  rec.redeemedBy = userId || 'anonymous';
  rec.redeemedAt = new Date().toISOString();
  save(db);
  return { success: true, plan: rec.plan, durationDays: rec.durationDays, message: '兑换成功' };
}

/** 列出卡密（管理用，脱敏可选） */
export function listKeys({ redeemOnly = false } = {}) {
  const db = load();
  return db.keys.filter(k => !redeemOnly || !k.isRedeemed);
}

/** 预生成一批卡密（可选：印刷/分销用） */
export function pregenerate(count = 10, plan = 'lifetime') {
  const db = load();
  const made = [];
  for (let i = 0; i < count; i++) {
    const keyCode = generateKey();
    const rec = { keyCode, plan, durationDays: 99999, transactionId: null, isRedeemed: false, redeemedBy: null, redeemedAt: null, issuedAt: new Date().toISOString(), note: 'pregenerated' };
    db.keys.push(rec); made.push(rec);
  }
  save(db);
  return made;
}
