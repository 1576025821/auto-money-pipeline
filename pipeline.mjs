/**
 * AutoMoney Pipeline · 全自动流水线调度器
 *
 * 链路：定时触发 → 发现机会 → Agent 立项 → 生成落地页 → 生成收款配置
 *      → 产出部署清单 → (人工审批关卡) → 发布
 *
 * 用法：node pipeline.mjs [周期数，默认 1]
 *
 * 安全边界（不可关闭）：
 *   - 不做任何真实支付、签约、发布动作
 *   - 花钱/发布/数据一律生成审批请求，等人工批准
 *   - 收款链接只是"配置模板"，不含任何真实账户密钥
 */
import Company, { ROLES, runCycles } from './engine/engine.mjs';
import {
  createLLMProvider, createSearchProvider, createOpportunitySource, loadIntel
} from './engine/providers.mjs';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SITES = join(ROOT, 'sites');
const OUT = join(ROOT, 'out');
mkdirSync(SITES, { recursive: true });
mkdirSync(OUT, { recursive: true });

const cycles = Number(process.argv[2] || 1);
const llm = createLLMProvider();
const search = createSearchProvider();
const intel = loadIntel();
const source = createOpportunitySource({ search, intel });

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'project';

console.log('┌────────────────────────────────────────────────────┐');
console.log('│  AutoMoney Pipeline · 全自动流水线                 │');
console.log(`│  LLM:     ${llm.name}${llm.live ? ` (${llm.model})` : ' [本地规则引擎降级]'}`);
console.log(`│  搜索:    ${search.name}${search.live ? ' [实时]' : ' [情报缓存]'}`);
console.log(`│  情报:    ${intel ? intel.opportunities.length + ' 条' : '无'}`);
console.log('│  边界:    资金/发布/数据 需人工审批（不可关闭）    │');
console.log('└────────────────────────────────────────────────────┘\n');

const company = new Company({
  name: 'AutoMoney-Pipeline',
  cycleHours: 24,
  approvalThresholdUSD: 100,
  maxDebateRounds: 3
});
company.setOpportunitySource(source);
company.setLLMAdapter(llm.live
  ? ({ role, roleInfo, task, context }) => llm.think({ role, roleInfo, task, context })
  : null);

const results = await runCycles(company, cycles);
const state = company.getState();

// ── 1. 落地页生成（从每个立项项目生成一个可部署的静态站）────────
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function buildLandingPage(project) {
  const idea = project.idea || {};
  const title = project.title || idea.title || 'New Project';
  const sig = idea.signal || idea.sig || 'A focused tool built to solve a real, validated problem.';
  const kw = (idea.keywords || []).slice(0, 6);
  const src = idea.source || {};
  const price = 19;
  const slugName = slug(title);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(sig)}">
<style>
:root{color-scheme:dark}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0b0f14;color:#e6edf3;line-height:1.6}
.wrap{max-width:820px;margin:0 auto;padding:64px 24px}
.tag{display:inline-block;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7ee787;border:1px solid #238636;border-radius:20px;padding:4px 12px;margin-bottom:24px}
h1{font-size:40px;line-height:1.2;font-weight:600;margin-bottom:20px;letter-spacing:-.02em}
.lead{font-size:18px;color:#9198a1;max-width:640px;margin-bottom:40px}
.cta{display:inline-flex;align-items:center;gap:8px;background:#238636;color:#fff;border:0;border-radius:8px;padding:14px 24px;font-size:16px;font-weight:600;cursor:pointer;text-decoration:none}
.cta:hover{background:#2ea043}
.price{font-size:13px;color:#9198a1;margin-top:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;margin:48px 0}
.card{background:#111820;border:1px solid #30363d;border-radius:12px;padding:20px}
.card h3{font-size:15px;font-weight:600;margin-bottom:8px}
.card p{font-size:13px;color:#9198a1}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:48px}
.chip{font-size:12px;color:#9198a1;border:1px solid #30363d;border-radius:16px;padding:4px 12px}
.disclaimer{border-top:1px solid #30363d;padding-top:24px;margin-top:64px;font-size:12px;color:#6e7681}
footer{margin-top:80px;font-size:12px;color:#484f58}
</style>
</head>
<body>
<div class="wrap">
<span class="tag">Early access</span>
<h1>${escapeHtml(title)}</h1>
<p class="lead">${escapeHtml(sig)}</p>
<a class="cta" href="#buy">Get early access →</a>
<div class="price">$${price} one-time · 14-day refund · Built by an autonomous agent system</div>
<div class="chips">${kw.map(k => `<span class="chip">${escapeHtml(k)}</span>`).join('')}</div>
<div class="grid">
<div class="card"><h3>Fast</h3><p>Does one thing well, without the bloat.</p></div>
<div class="card"><h3>Open</h3><p>Transparent pricing, no dark patterns.</p></div>
<div class="card"><h3>Improving</h3><p>Shipped and iterated by an AI agent crew.</p></div>
</div>
<div id="buy" class="card">
<h3>Get early access</h3>
<p style="margin-top:8px">Payment link is configured in <code>payment.json</code>. Connect your own Lemon Squeezy / Creem / 面包多 account before going live — the agent cannot own a payment account for you.</p>
</div>
<p class="disclaimer">This page was auto-generated by an AI agent system from a public opportunity signal. ${src.publisher ? `Signal source: ${escapeHtml(src.publisher)}${src.date ? ' (' + escapeHtml(src.date) + ')' : ''}.` : ''} Verify the claim before paying. No revenue is guaranteed.</p>
<footer>Auto-generated by AutoMoney Pipeline · Human review required before publish</footer>
</div>
</body>
</html>`;
}

// ── 2. 收款配置生成（不含任何真实密钥，只是模板 + 真实费率数据）────
function buildPaymentConfig(project) {
  const title = project.title || project.idea?.title || 'Project';
  const price = 19;
  return {
    product: title,
    priceUSD: price,
    currency: 'USD',
    status: 'CONFIG_REQUIRED_HUMAN_ACTION',
    note: 'Agent 不能代持收款账户。选择以下任一 MoR/代征平台，用你自己的实名账户创建产品后，把链接填入 checkoutUrl。',
    recommended: [
      { platform: 'Lemon Squeezy',门槛: '个人身份证/护照', fee: '5% + $0.50', settlement: '净额 30 天', webhook: true },
      { platform: 'Creem', 门槛: '个人即可', fee: '约 5% + 固定费', settlement: '每周', webhook: true },
      { platform: '面包多', 门槛: '仅需身份证', fee: '3%~5%', settlement: 'T+3~T+7', webhook: true },
      { platform: '爱发电', 门槛: '仅需身份证', fee: '6%', settlement: 'T+15', webhook: true }
    ],
    checkoutUrl: null,
    webhook: {
      required: true,
      checks: ['HMAC-SHA256 签名校验', 'transaction_id 幂等去重', '实付金额校验'],
      template: '见 skills/indie-developer-payment-compliance-advisor/templates/payment-webhook-verify.ts'
    },
    warning: '禁止使用任何"免签挂机/短信监听"方案——会导致微信/支付宝账户被永久风控或承担法律责任。'
  };
}

// ── 3. 产出所有项目产物 ──────────────────────────────────────
const projTitle = (p) => p.title || p.idea?.title || 'Project';
const projScore = (p) => p.score ?? p.idea?.score ?? null;

const manifest = [];
for (const [idx, project] of company.projects.entries()) {
  const dirName = `${String(idx + 1).padStart(2, '0')}-${slug(projTitle(project))}`;
  const dir = join(SITES, dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), buildLandingPage(project), 'utf8');
  writeFileSync(join(dir, 'payment.json'), JSON.stringify(buildPaymentConfig(project), null, 2), 'utf8');
  manifest.push({
    dir: `sites/${dirName}`,
    title: projTitle(project),
    score: projScore(project),
    stage: project.stage,
    source: project.idea?.source?.publisher || null,
    payment: 'CONFIG_REQUIRED',
    publish: 'PENDING_HUMAN_APPROVAL'
  });
}

writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  cycles,
  intelSource: state.intelMeta.describe,
  siteCount: manifest.length,
  sites: manifest,
  approvals: state.approvals,
  safety: 'No payment, signing, or publishing actions were performed. All gated for human approval.'
}, null, 2), 'utf8');

writeFileSync(join(OUT, 'state.json'), JSON.stringify(state, null, 2), 'utf8');

console.log('\n━━━ 流水线产物 ━━━');
console.log(`  生成落地页: ${manifest.length} 个 (sites/)`);
console.log(`  收款配置:   ${manifest.length} 份 (payment.json，待你填账户)`);
console.log(`  部署清单:   out/manifest.json`);
console.log(`  状态快照:   out/state.json`);
console.log('\n  审批关卡（需你人工处理）:');
for (const a of state.approvals) console.log(`   ⛔ ${a.type}: ${a.reason}`);
console.log('\n  安全边界：未执行任何支付/签约/发布动作。');
console.log('  下一步：填收款账户 → 人工审批 → 部署到 Cloudflare Pages。');
