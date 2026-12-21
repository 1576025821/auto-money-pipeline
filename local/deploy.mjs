/**
 * 本地部署脚本
 *
 * 用法：
 *   node local/deploy.mjs              # 自动：有 CF token 走云端，没有走本地预览
 *   node local/deploy.mjs --local      # 强制本地静态服务器
 *   node local/deploy.mjs --cloud      # 强制 Cloudflare Pages（需 token）
 *   node local/deploy.mjs --serve      # 常驻本地服务器（托管所有生成站点）
 *
 * 安全：部署的是"生成产物"，仍需人工审批后才应公开。默认记录为 PREVIEW。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, has, ROOT } from './lib/env.mjs';

const SITES = join(ROOT, 'sites');
const OUT = join(ROOT, 'out');
const DEPLOY_LOG = join(OUT, 'deployments.json');
mkdirSync(OUT, { recursive: true });

const args = process.argv.slice(2);
const mode = args.includes('--cloud') ? 'cloud' : args.includes('--local') ? 'local' : (has('CLOUDFLARE_API_TOKEN') ? 'cloud' : 'local');
const serve = args.includes('--serve');

function listSites() {
  if (!existsSync(SITES)) return [];
  return readdirSync(SITES).filter(d => {
    const p = join(SITES, d);
    return statSync(p).isDirectory() && existsSync(join(p, 'index.html'));
  });
}
function loadLog() {
  try { return JSON.parse(readFileSync(DEPLOY_LOG, 'utf8')); } catch { return { deployments: [] }; }
}
function saveLog(log) { writeFileSync(DEPLOY_LOG, JSON.stringify(log, null, 2), 'utf8'); }

// ---------- 云端部署：Cloudflare Pages via wrangler ----------
async function deployCloud(siteDirs) {
  const prefix = env('CF_PROJECT_PREFIX', 'automoney');
  const results = [];
  for (const d of siteDirs) {
    const project = `${prefix}-${d.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
    const dir = join(SITES, d);
    results.push(await new Promise((resolve) => {
      console.log(`  ☁ 部署 ${d} → ${project}`);
      const child = spawn('npx', ['wrangler', 'pages', 'deploy', dir, '--project-name', project], {
        cwd: ROOT, env: { ...process.env }, shell: process.platform === 'win32'
      });
      let buf = '';
      child.stdout.on('data', x => { buf += x; });
      child.stderr.on('data', x => { buf += x; });
      child.on('close', (code) => {
        const urlMatch = buf.match(/https:\/\/[^\s]+\.pages\.dev/);
        resolve({ site: d, project, mode: 'cloudflare-pages', url: urlMatch ? urlMatch[0] : null, exitCode: code, at: new Date().toISOString() });
      });
      child.on('error', (e) => resolve({ site: d, project, mode: 'cloudflare-pages', url: null, error: e.message, at: new Date().toISOString() }));
    }));
  }
  return results;
}

// ---------- 本地静态服务器 ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function startLocalServer(port) {
  const server = createServer((req, res) => {
    try {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      // 根路径：站点索引
      if (urlPath === '/' || urlPath === '/index.html') {
        const sites = listSites();
        const links = sites.map(d => `<li><a href="/${encodeURIComponent(d)}/">${escapeHtml(d)}</a></li>`).join('') || '<li>（还没有站点，先跑 node local/daemon.mjs --once）</li>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>AutoMoney 本地站点</title>
<style>body{font-family:system-ui;background:#0b0f14;color:#e6edf3;max-width:720px;margin:60px auto;padding:0 20px}a{color:#7ee787}li{margin:8px 0}.note{color:#9198a1;font-size:13px}</style></head>
<body><h1>本地预览站点</h1><p class="note">这些是自动生成的落地页，公开前需人工审批 + 填收款链接。</p><ul>${links}</ul></body></html>`);
        return;
      }
      // 安全：防目录穿越
      const clean = normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[/\\]+/, '');
      let target = join(SITES, clean);
      if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html');
      if (!existsSync(target) || !target.startsWith(SITES)) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[extname(target)] || 'application/octet-stream' });
      res.end(readFileSync(target));
    } catch { res.writeHead(500); res.end('Server error'); }
  });
  server.listen(port, () => {
    console.log(`\n  ✓ 本地服务器已启动：http://localhost:${port}`);
    console.log(`    站点索引：http://localhost:${port}/`);
    console.log('    按 Ctrl+C 停止\n');
  });
  return server;
}
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- 主逻辑 ----------
const siteDirs = listSites();
console.log('\n=== AutoMoney 部署 ===');
console.log(`  模式: ${mode === 'cloud' ? 'Cloudflare Pages' : '本地预览'}`);
console.log(`  站点: ${siteDirs.length} 个\n`);

if (mode === 'cloud') {
  if (!has('CLOUDFLARE_ACCOUNT_ID')) console.log('  ⚠ 未设 CLOUDFLARE_ACCOUNT_ID，wrangler 可能要求交互登录');
  const results = await deployCloud(siteDirs);
  const log = loadLog();
  log.deployments.push(...results);
  saveLog(log);
  results.forEach(r => console.log(`  ${r.url ? '✓' : '✗'} ${r.site} → ${r.url || '未取得 URL（exit ' + r.exitCode + '）'}`));
  console.log(`\n  部署记录已写入 ${DEPLOY_LOG}`);
} else {
  const port = Number(env('SITE_PORT', '8899'));
  const log = loadLog();
  siteDirs.forEach(d => log.deployments.push({ site: d, mode: 'local-preview', url: `http://localhost:${port}/${encodeURIComponent(d)}/`, at: new Date().toISOString() }));
  saveLog(log);
  console.log(`  本地预览地址：`);
  siteDirs.forEach(d => console.log(`    http://localhost:${port}/${encodeURIComponent(d)}/`));
  if (serve) {
    const server = startLocalServer(port);
    process.on('SIGINT', () => { server.close(); process.exit(0); });
  } else {
    console.log(`\n  （加 --serve 参数可常驻启动服务器，或直接用 dashboard 的预览功能）`);
  }
}
