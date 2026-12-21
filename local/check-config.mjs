/**
 * 本地配置自检：node local/check-config.mjs
 * 只读检查，不改任何东西。告诉你哪些能力已激活、哪些缺配置、怎么补。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env, has, mask, ROOT, ENV_PATH } from './lib/env.mjs';

const C = {
  g: (s) => `\x1b[32m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m`,
  r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[90m${s}\x1b[0m`, b: (s) => `\x1b[1m${s}\x1b[0m`
};
const mark = (ok, warn = false) => ok ? C.g('[已配置]') : warn ? C.y('[可选]') : C.r('[未配置]');

console.log('\n' + C.b('AutoMoney 本地配置自检') + '\n' + '='.repeat(56));

// .env 文件
console.log('\n■ 配置文件');
if (existsSync(ENV_PATH)) {
  console.log(`  ${C.g('[OK]')} 找到 .env（${ENV_PATH}）`);
} else {
  console.log(`  ${C.y('[提示]')} 没有 .env，当前全用默认值/环境变量`);
  console.log(`         ${C.d('cp .env.example .env 然后按 收款账号开通指南.md 填写')}`);
}

// Node 版本
console.log('\n■ 运行环境');
const [maj] = process.versions.node.split('.').map(Number);
console.log(`  ${maj >= 18 ? C.g('[OK]') : C.r('[不足]')} Node ${process.versions.node}（需 ≥18，推荐 22）`);

// LLM
console.log('\n■ 1. LLM 大脑（Agent 是否真实思考）');
const backend = env('LLM_BACKEND', 'auto');
const llmKeys = ['DEEPSEEK_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
const llmSet = llmKeys.filter(has);
console.log(`  LLM_BACKEND = ${backend}`);
if (llmSet.length) llmSet.forEach(k => console.log(`  ${mark(true)} ${k} = ${mask(env(k))}`));
else console.log(`  ${mark(false)} 无 LLM key → 将用本地规则引擎（零成本，但不会"真实推理"）`);
if (has('OLLAMA_MODEL') || has('ENABLE_OLLAMA')) console.log(`  ${mark(true)} Ollama 本地模型 = ${env('OLLAMA_MODEL', 'qwen2.5:7b')}`);

// 搜索
console.log('\n■ 2. 联网搜索（是否实时发现机会）');
const sKeys = ['TAVILY_API_KEY', 'SERPER_API_KEY', 'BRAVE_API_KEY'];
const sSet = sKeys.filter(has);
if (sSet.length) sSet.forEach(k => console.log(`  ${mark(true)} ${k} = ${mask(env(k))}`));
else console.log(`  ${mark(false)} 无搜索 key → 用 intel.json 情报缓存（${countIntel()} 条真实机会）`);
console.log(`  ${has('ENABLE_DDG_SEARCH') ? mark(true) : mark(false, true)} ENABLE_DDG_SEARCH=1 可零成本免费搜索`);

// 部署
console.log('\n■ 3. 自动部署（是否自动上线）');
console.log(`  ${mark(has('CLOUDFLARE_API_TOKEN'))} CLOUDFLARE_API_TOKEN = ${mask(env('CLOUDFLARE_API_TOKEN'))}`);
console.log(`  ${mark(has('CLOUDFLARE_ACCOUNT_ID'))} CLOUDFLARE_ACCOUNT_ID = ${mask(env('CLOUDFLARE_ACCOUNT_ID'))}`);
if (!has('CLOUDFLARE_API_TOKEN')) console.log(`  ${C.d('       → 不配也能本地看站点；要公网 *.pages.dev 需填这两项')}`);

// 收款
console.log('\n■ 4. 收款验签（收到钱自动发卡密）');
console.log(`  ${mark(has('PAYMENT_WEBHOOK_SECRET'))} PAYMENT_WEBHOOK_SECRET = ${mask(env('PAYMENT_WEBHOOK_SECRET'))}`);
console.log(`  ${mark(true)} EXPECTED_PRICE_USD = ${env('EXPECTED_PRICE_USD', '19')}（金额校验基准）`);
if (!has('PAYMENT_WEBHOOK_SECRET')) console.log(`  ${C.d('       → 收款平台后台拿 secret 填入，否则 webhook 会拒绝所有回调')}`);

// 审批边界
console.log('\n■ 5. 安全边界');
console.log(`  ${has('AUTO_APPROVE') ? C.y('[已放开] AUTO_APPROVE=1 自动放行发布') : C.g('[保护中] 资金/发布/数据需人工审批')}`);

// 产物
console.log('\n■ 6. 现有产物');
const sitesDir = join(ROOT, 'sites');
const manifestPath = join(ROOT, 'out', 'manifest.json');
if (existsSync(manifestPath)) {
  const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
  console.log(`  ${mark(true)} 已生成 ${m.siteCount || 0} 个站点，最近生成 ${m.generatedAt}`);
} else console.log(`  ${mark(false)} 还没有产物 → node local/daemon.mjs --once 立即跑一次`);

// 结论
console.log('\n' + '='.repeat(56));
const ready = { brain: llmSet.length > 0 || has('OLLAMA_MODEL'), search: sSet.length > 0 || has('ENABLE_DDG_SEARCH'), deploy: has('CLOUDFLARE_API_TOKEN'), pay: has('PAYMENT_WEBHOOK_SECRET') };
console.log(C.b('能力清单：'));
console.log(`  发现机会   ${C.g('✓ 就绪')}  ${ready.search ? '实时联网' : '情报缓存（15 条真实机会）'}`);
console.log(`  Agent 思考 ${ready.brain ? C.g('✓ 真实 LLM') : C.y('△ 本地规则引擎')}`);
console.log(`  生成落地页 ${C.g('✓ 就绪')}  零依赖`);
console.log(`  自动部署   ${ready.deploy ? C.g('✓ Cloudflare') : C.y('△ 仅本地')}`);
console.log(`  收钱发卡密 ${ready.pay ? C.g('✓ 就绪') : C.y('△ 待填 webhook secret')}`);
console.log('\n' + C.d('说明：没有 LLM key / 收款账号也能跑完整流程（降级模式），只是不真实推理、不真收钱。') + '\n');

function countIntel() {
  try {
    const p = join(ROOT, 'engine', 'intel.json');
    return JSON.parse(readFileSync(p, 'utf8')).opportunities.length;
  } catch { return 0; }
}
