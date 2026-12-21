/**
 * 本地定时守护进程 —— 替代 GitHub Actions，让全自动流程在你本机跑
 *
 * 用法：
 *   node local/daemon.mjs --once       # 立即跑一次然后退出（测试用）
 *   node local/daemon.mjs              # 常驻，每天 HH:MM 自动跑
 *   node local/daemon.mjs --interval 5 # 每 5 分钟跑一次（测试用）
 *
 * 行为：spawn pipeline.mjs → 记录运行日志 → 写运行状态供控制台读取
 * 安全：只调用流水线（生成产物），不做任何支付/发布/数据动作
 */
import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, has, ROOT } from './lib/env.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(ROOT, 'out');
const RUN_LOG = join(OUT, 'daemon.log');
const STATUS = join(OUT, 'daemon-status.json');
mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
const once = args.includes('--once');
const intervalIdx = args.indexOf('--interval');
const intervalMin = intervalIdx >= 0 ? Number(args[intervalIdx + 1]) : 0;

const st = () => new Date().toISOString();
function log(msg) {
  const line = `[${st()}] ${msg}`;
  console.log(line);
  try { appendFileSync(RUN_LOG, line + '\n', 'utf8'); } catch {}
}
function writeStatus(patch) {
  let cur = {};
  try { if (existsSync(STATUS)) cur = JSON.parse(readFileSync(STATUS, 'utf8')); } catch {}
  writeFileSync(STATUS, JSON.stringify({ ...cur, ...patch, updatedAt: st() }, null, 2), 'utf8');
}

/** 跑一次流水线，返回 Promise<{code, durationMs}> */
function runPipeline() {
  return new Promise((resolve) => {
    const started = Date.now();
    log('▶ 启动流水线 pipeline.mjs ...');
    writeStatus({ running: true, lastStartedAt: st(), lastError: null });
    const child = spawn(process.execPath, [join(ROOT, 'pipeline.mjs'), '1'], {
      cwd: ROOT,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let outBuf = '', errBuf = '';
    child.stdout.on('data', d => { outBuf += d; process.stdout.write(d); });
    child.stderr.on('data', d => { errBuf += d; process.stderr.write(d); });
    child.on('close', (code) => {
      const dur = Date.now() - started;
      const ok = code === 0;
      log(`${ok ? '✓' : '✗'} 流水线结束（exit ${code}，耗时 ${(dur / 1000).toFixed(1)}s）`);
      let siteCount = 0;
      try {
        const m = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
        siteCount = m.siteCount || 0;
      } catch {}
      writeStatus({
        running: false,
        lastFinishedAt: st(),
        lastExitCode: code,
        lastDurationMs: dur,
        lastSiteCount: siteCount,
        lastError: ok ? null : (errBuf.trim().slice(-500) || '未知错误'),
        runCount: (readRunCount() + 1)
      });
      resolve({ code, durationMs: dur, ok });
    });
    child.on('error', (e) => {
      log(`✗ 无法启动子进程：${e.message}`);
      writeStatus({ running: false, lastError: e.message });
      resolve({ code: -1, durationMs: 0, ok: false });
    });
  });
}
function readRunCount() {
  try { return JSON.parse(readFileSync(STATUS, 'utf8')).runCount || 0; } catch { return 0; }
}

/** 计算到下一次运行还剩多少毫秒 */
function msUntilNext() {
  if (intervalMin > 0) return intervalMin * 60 * 1000;
  const h = Number(env('RUN_HOUR', '8'));
  const m = Number(env('RUN_MINUTE', '30'));
  const now = new Date();
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}
function fmtWait(ms) {
  const min = Math.round(ms / 60000);
  if (min >= 60) return `${Math.floor(min / 60)} 小时 ${min % 60} 分`;
  return `${min} 分钟`;
}

// ---- 主逻辑 ----
console.log('\n┌────────────────────────────────────────────────────┐');
console.log('│  AutoMoney 本地守护进程                            │');
console.log(`│  LLM: ${env('LLM_BACKEND', 'auto').padEnd(10)} 收款密钥: ${has('PAYMENT_WEBHOOK_SECRET') ? '已配置' : '未配置'}      │`);
console.log('│  安全边界: 不自动花钱/发布/处理数据                │');
console.log('└────────────────────────────────────────────────────┘\n');

if (once) {
  await runPipeline();
  process.exit(0);
}

writeStatus({ running: false, mode: intervalMin > 0 ? `每 ${intervalMin} 分钟` : `每天 ${env('RUN_HOUR', '8')}:${String(env('RUN_MINUTE', '30')).padStart(2, '0')}` });
log(`守护进程启动，调度模式：${intervalMin > 0 ? `每 ${intervalMin} 分钟` : `每天 ${env('RUN_HOUR', '8')}:${env('RUN_MINUTE', '30')}`}`);

let timer = null;
function schedule() {
  const wait = msUntilNext();
  log(`下次运行：${fmtWait(wait)} 后`);
  timer = setTimeout(async () => {
    await runPipeline();
    schedule();
  }, wait);
  // 注意：不能 unref。unref 会让事件循环为空后进程直接退出，守护进程秒退。
  // 如需阻止退出可加一个空的 keepalive handle；这里保留默认行为让进程常驻。
}
schedule();

// 优雅退出
const shutdown = () => {
  log('收到退出信号，守护进程停止');
  if (timer) clearTimeout(timer);
  writeStatus({ running: false, daemonStopped: true });
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
