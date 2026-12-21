/**
 * 本地可视化控制台 —— 全自动流程的操作中枢
 *
 * 用法：node local/dashboard.mjs  然后打开 http://localhost:8787
 *
 * 功能：
 *   - 总览：配置状态、定时任务状态、生成站点、部署、收款订单
 *   - 一键操作：立即跑一次流水线、触发部署、打开站点预览
 *   - 审批关卡：查看待审批项，人工批准后记录（不自动发布）
 *   - 托管生成的落地页（/site/<目录>/）
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, has, mask, ROOT } from './lib/env.mjs';

const PORT = Number(env('DASHBOARD_PORT', '8787'));
const SITES = join(ROOT, 'sites');
const OUT = join(ROOT, 'out');
const APPROVALS = join(OUT, 'approvals.json');

function readJSON(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
}
function listSites() {
  if (!existsSync(SITES)) return [];
  return readdirSync(SITES).filter(d => {
    const p = join(SITES, d);
    return statSync(p).isDirectory() && existsSync(join(p, 'index.html'));
  });
}
function state() {
  const manifest = readJSON(join(OUT, 'manifest.json'), null);
  const daemon = readJSON(join(OUT, 'daemon-status.json'), {});
  const deployments = readJSON(join(OUT, 'deployments.json'), { deployments: [] });
  const orders = readJSON(join(OUT, 'orders.json'), { orders: [] });
  const approvals = readJSON(APPROVALS, []);
  const sites = listSites().map(d => {
    const pay = readJSON(join(SITES, d, 'payment.json'), {});
    const html = readFileSync(join(SITES, d, 'index.html'), 'utf8');
    const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || d;
    const dep = deployments.deployments.filter(x => x.site === d).slice(-1)[0];
    return {
      dir: d, title, checkoutUrl: pay.checkoutUrl || null,
      deployUrl: dep?.url || null,
      previewUrl: `/site/${encodeURIComponent(d)}/`
    };
  });
  return {
    config: {
      llm: has('DEEPSEEK_API_KEY') || has('OPENAI_API_KEY') || has('ANTHROPIC_API_KEY') ? '真实 LLM' : '本地规则引擎',
      llmBackend: env('LLM_BACKEND', 'auto'),
      search: has('TAVILY_API_KEY') || has('SERPER_API_KEY') || has('BRAVE_API_KEY') ? '实时联网' : (has('ENABLE_DDG_SEARCH') ? '免费搜索' : '情报缓存'),
      deploy: has('CLOUDFLARE_API_TOKEN') ? 'Cloudflare 就绪' : '仅本地预览',
      payment: has('PAYMENT_WEBHOOK_SECRET') ? '验签就绪' : '待填 secret'
    },
    daemon,
    manifest,
    sites,
    orders: orders.orders,
    approvals
  };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderHTML(s) {
  const cfg = s.config;
  const daemon = s.daemon;
  const sites = s.sites;
  const orders = s.orders;
  const approvals = s.approvals;
  const siteCards = sites.map(x => `
    <div class="card">
      <div class="card-title">${escapeHtml(x.title)}</div>
      <div class="card-dir">${escapeHtml(x.dir)}</div>
      <div class="card-actions">
        <a class="btn btn-sm" href="${x.previewUrl}" target="_blank">预览</a>
        ${x.deployUrl ? `<a class="btn btn-sm btn-ghost" href="${escapeHtml(x.deployUrl)}" target="_blank">线上</a>` : ''}
        ${x.checkoutUrl ? `<span class="badge ok">收款已挂</span>` : `<span class="badge warn">收款待配置</span>`}
      </div>
    </div>`).join('') || '<p class="empty">还没有站点。点「立即运行」生成。</p>';

  const orderRows = orders.slice(-8).reverse().map(o => `
    <tr><td>${escapeHtml(String(o.transactionId).slice(0, 24))}</td><td>${escapeHtml(o.status)}</td>
    <td>$${o.paid ?? '—'}</td><td>${escapeHtml(o.platform || '')}</td><td>${escapeHtml(o.receivedAt?.slice(0, 19) || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">还没有收款记录</td></tr>';

  const approvalRows = approvals.map((a, i) => `
    <div class="approval"><span class="badge warn">PENDING</span> ${escapeHtml(a.reason || a.type || '待审批')}
      <button class="btn btn-sm" onclick="approve(${i})">批准</button></div>`).join('') || '<p class="empty">无待审批项（审批关卡在 out/manifest.json）</p>';

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>AutoMoney 控制台</title>
<style>
:root{color-scheme:dark;--bg:#0b0f14;--card:#111820;--border:#30363d;--fg:#e6edf3;--mut:#9198a1;--ok:#7ee787;--warn:#e3b341;--err:#f85149}
*{box-sizing:border-box;margin:0;padding:0}body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:var(--bg);color:var(--fg);line-height:1.6}
.wrap{max-width:1100px;margin:0 auto;padding:40px 24px}h1{font-size:28px;font-weight:600;margin-bottom:4px}.sub{color:var(--mut);font-size:14px;margin-bottom:32px}
.bar{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:28px}.btn{background:#238636;color:#fff;border:1px solid #2ea043;border-radius:8px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-block}
.btn:hover{background:#2ea043}.btn-ghost{background:transparent;border-color:var(--border);color:var(--fg)}.btn-ghost:hover{background:#1c2530}.btn-sm{padding:5px 12px;font-size:12px}.btn:disabled{opacity:.5;cursor:wait}
.section{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:22px;margin-bottom:20px}.section h2{font-size:16px;font-weight:600;margin-bottom:16px;display:flex;align-items:center;gap:8px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.cell{background:#0d141c;border:1px solid var(--border);border-radius:8px;padding:14px}.cell .k{font-size:12px;color:var(--mut)}.cell .v{font-size:15px;margin-top:4px;font-weight:600}
.card{background:#0d141c;border:1px solid var(--border);border-radius:10px;padding:16px}.card-title{font-weight:600;margin-bottom:4px}.card-dir{font-size:11px;color:var(--mut);word-break:break-all;margin-bottom:12px}.card-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.badge{font-size:11px;padding:3px 9px;border-radius:12px;border:1px solid var(--border)}.badge.ok{color:var(--ok);border-color:#238636}.badge.warn{color:var(--warn);border-color:#9e6a03}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--border)}th{color:var(--mut);font-weight:500}.empty{color:var(--mut);font-size:13px;padding:8px 0}
.approval{display:flex;align-items:center;gap:10px;padding:8px 0;font-size:13px}.approval .btn{margin-left:auto}
.note{font-size:12px;color:var(--mut);margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}
#toast{position:fixed;bottom:24px;right:24px;background:#1c2530;border:1px solid var(--border);border-radius:8px;padding:12px 18px;font-size:13px;display:none;z-index:99}
.dot{width:8px;height:8px;border-radius:50%;display:inline-block}.dot.ok{background:var(--ok)}.dot.warn{background:var(--warn)}
</style></head><body><div class="wrap">
<h1>AutoMoney 全自动流水线</h1><p class="sub">本地控制台 · 发现机会 → Agent 立项 → 生成落地页 → 部署 → 收款发卡密</p>

<div class="bar">
  <button class="btn" id="btnRun" onclick="runNow()">▶ 立即运行一次</button>
  <button class="btn btn-ghost" onclick="location.reload()">刷新状态</button>
  <a class="btn btn-ghost" href="/api/download-manifest" target="_blank">下载产物清单</a>
</div>

<div class="section"><h2>系统状态</h2><div class="grid">
  <div class="cell"><div class="k">Agent 大脑</div><div class="v"><span class="dot ${cfg.llm==='真实 LLM'?'ok':'warn'}"></span> ${escapeHtml(cfg.llm)}</div></div>
  <div class="cell"><div class="k">机会发现</div><div class="v"><span class="dot ok"></span> ${escapeHtml(cfg.search)}</div></div>
  <div class="cell"><div class="k">部署能力</div><div class="v"><span class="dot ${cfg.deploy.includes('Cloudflare')?'ok':'warn'}"></span> ${escapeHtml(cfg.deploy)}</div></div>
  <div class="cell"><div class="k">收款验签</div><div class="v"><span class="dot ${cfg.payment.includes('就绪')?'ok':'warn'}"></span> ${escapeHtml(cfg.payment)}</div></div>
  <div class="cell"><div class="k">定时任务</div><div class="v">${daemon.running ? '<span class="dot warn"></span> 运行中' : (daemon.runCount ? '已运行 '+daemon.runCount+' 次' : '未启动')}</div></div>
  <div class="cell"><div class="k">最近生成</div><div class="v">${daemon.lastFinishedAt ? escapeHtml(daemon.lastFinishedAt.slice(0,19)) : '—'}</div></div>
</div><p class="note">安全边界：默认不自动花钱、不自动发布、不处理用户数据。发布前需人工审批。</p></div>

<div class="section"><h2>生成的站点 <span class="badge">${sites.length}</span></h2><div class="grid">${siteCards}</div></div>

<div class="section"><h2>人工审批关卡</h2>${approvalRows}</div>

<div class="section"><h2>收款订单 <span class="badge">${orders.length}</span></h2>
<table><thead><tr><th>交易ID</th><th>状态</th><th>实付</th><th>平台</th><th>时间</th></tr></thead><tbody>${orderRows}</tbody></table>
<p class="note">收款服务需单独启动：<code>node local/webhook-server.mjs</code>。Webhook 三板斧：验签 / 幂等 / 金额校验。</p></div>

<div id="toast"></div></div>
<script>
function toast(m){const t=document.getElementById('toast');t.textContent=m;t.style.display='block';setTimeout(()=>t.style.display='none',4000)}
async function runNow(){const b=document.getElementById('btnRun');b.disabled=true;b.textContent='运行中...';try{const r=await fetch('/api/run',{method:'POST'});const j=await r.json();toast(j.ok?'流水线完成，正在刷新...':'运行失败：'+j.reason);if(j.ok)setTimeout(()=>location.reload(),1200)}catch(e){toast('请求失败：'+e.message)}finally{b.disabled=false;b.textContent='▶ 立即运行一次'}}
async function approve(i){const r=await fetch('/api/approve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({index:i})});const j=await r.json();toast(j.reason||'已记录');setTimeout(()=>location.reload(),800)}
</script></body></html>`;
}

async function runPipeline() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join(ROOT, 'pipeline.mjs'), '1'], { cwd: ROOT, env: { ...process.env } });
    child.on('close', code => resolve({ ok: code === 0, reason: code === 0 ? 'ok' : 'exit ' + code }));
    child.on('error', e => resolve({ ok: false, reason: e.message }));
  });
}

const server = createServer(async (req, res) => {
  const url = (req.url || '').split('?')[0];
  try {
    if (req.method === 'POST' && url === '/api/run') {
      const r = await runPipeline();
      return json(res, 200, r);
    }
    if (req.method === 'POST' && url === '/api/approve') {
      let body = ''; req.on('data', c => body += c);
      await new Promise(r => req.on('end', r));
      const { index } = JSON.parse(body || '{}');
      const approvals = readJSON(APPROVALS, []);
      if (approvals[index]) { approvals[index].approved = true; approvals[index].approvedAt = new Date().toISOString(); }
      writeFileSync(APPROVALS, JSON.stringify(approvals, null, 2), 'utf8');
      return json(res, 200, { ok: true, reason: '已人工批准（记录已保存，未自动发布）' });
    }
    if (req.method === 'GET' && url === '/api/state') return json(res, 200, state());
    if (req.method === 'GET' && url === '/api/download-manifest') {
      const p = join(OUT, 'manifest.json');
      const data = existsSync(p) ? readFileSync(p) : '{}';
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename=manifest.json' });
      return res.end(data);
    }
    if (req.method === 'GET' && url.startsWith('/site/')) {
      const clean = decodeURIComponent(url.slice(6)).replace(/^[/\\]+/, '');
      let target = join(SITES, clean);
      if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
      if (!existsSync(target) || !target.startsWith(SITES)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[extname(target)] || 'application/octet-stream' });
      return res.end(readFileSync(target));
    }
    if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderHTML(state()));
    }
    json(res, 404, { ok: false, reason: 'Not found' });
  } catch (e) {
    json(res, 500, { ok: false, reason: e.message });
  }
});
function json(res, status, obj) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj, null, 2)); }

server.listen(PORT, () => {
  console.log(`\n  ✓ AutoMoney 控制台已启动：http://localhost:${PORT}`);
  console.log('    按 Ctrl+C 停止\n');
});
process.on('SIGINT', () => { server.close(); process.exit(0); });
