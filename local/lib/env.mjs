/**
 * 零依赖 .env 加载器（Node 18+）
 * - 找到项目根的 .env，解析 KEY=VALUE，注入 process.env
 * - 不覆盖已存在的环境变量（命令行/CI 显式设置的优先）
 * - 永不打印 value，避免密钥泄露
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..'); // auto-money-pipeline/
export const ENV_PATH = join(ROOT, '.env');

/** 加载 .env，返回本次实际注入的 key 名数组（不含值） */
export function loadEnv({ path = ENV_PATH, force = false } = {}) {
  if (!existsSync(path)) return [];
  const injected = [];
  const text = readFileSync(path, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let val = line.slice(eq + 1).trim();
    // 去包裹引号
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (force || !Object.prototype.hasOwnProperty.call(process.env, key)) {
      process.env[key] = val;
      injected.push(key);
    }
  }
  return injected;
}

/** 读取单个环境变量（带默认值） */
export function env(key, fallback = '') {
  return (typeof process.env[key] !== 'undefined' && process.env[key] !== '') ? process.env[key] : fallback;
}

/** 是否已设置 */
export function has(key) {
  return Boolean(env(key));
}

/** 脱敏展示：只显示首 3 位 + 尾 2 位 */
export function mask(value) {
  if (!value) return '(unset)';
  const s = String(value);
  if (s.length <= 6) return s.slice(0, 1) + '***';
  return s.slice(0, 3) + '***' + s.slice(-2);
}

loadEnv();
export default { loadEnv, env, has, mask, ROOT, ENV_PATH };
