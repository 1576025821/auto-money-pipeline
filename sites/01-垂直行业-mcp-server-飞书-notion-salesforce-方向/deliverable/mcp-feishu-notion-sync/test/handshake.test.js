#!/usr/bin/env node
/**
 * MCP 协议端到端自测（零依赖）
 * ---------------------------------------------------------------
 * 拉起 src/index.js，走完整握手：initialize → initialized → tools/list
 * → tools/call(sync_status) → 未知方法应返回 -32601。
 * 全部通过则退出码 0，任一失败退出码 1。
 *
 * 运行：node test/handshake.test.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(__dirname, '..', 'src', 'index.js');

let passed = 0;
let failed = 0;

function assert(name, cond, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } else {
    failed += 1;
    console.log(`  [FAIL] ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
child.stderr.on('data', (d) => (stderr += d.toString()));

const pending = new Map();
let buf = '';

child.stdout.on('data', (d) => {
  buf += d.toString();
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});

let nextId = 1;
function request(method, params = {}, timeoutMs = 8000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} 超时 ${timeoutMs}ms`));
    }, timeoutMs);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function notify(method, params = {}) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

console.log('=== MCP 握手自测 ===');

try {
  // 1. initialize
  const init = await request('initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'handshake-test', version: '1.0.0' },
  });
  assert('initialize 返回 protocolVersion', init.result?.protocolVersion === '2024-11-05',
    JSON.stringify(init).slice(0, 120));
  assert('initialize 返回 serverInfo', init.result?.serverInfo?.name === 'mcp-feishu-notion-sync');
  assert('initialize 声明 tools 能力', Boolean(init.result?.capabilities?.tools));

  // 2. initialized 通知（无 id，不应回包）
  notify('notifications/initialized');

  // 3. ping
  const ping = await request('ping');
  assert('ping 正常返回', ping.result !== undefined);

  // 4. tools/list
  const list = await request('tools/list');
  const tools = list.result?.tools || [];
  assert('tools/list 返回 11 个工具', tools.length === 11, `实际 ${tools.length} 个`);
  const names = tools.map((t) => t.name);
  const expected = [
    'feishu_read_doc',
    'feishu_append_doc',
    'feishu_search_docs',
    'feishu_list_bitable_records',
    'feishu_create_bitable_record',
    'notion_query_database',
    'notion_create_page',
    'notion_update_page',
    'notion_read_page',
    'sync_feishu_to_notion',
    'sync_status',
  ];
  const missing = expected.filter((n) => !names.includes(n));
  assert('工具名齐全', missing.length === 0, `缺少 ${missing.join(',')}`);
  assert(
    '每个工具都有 inputSchema',
    tools.every((t) => t.inputSchema && t.inputSchema.type === 'object')
  );

  // 5. tools/call —— sync_status（不需要凭证，应正常返回诊断文本）
  const call = await request('tools/call', { name: 'sync_status', arguments: {} });
  const text = call.result?.content?.[0]?.text || '';
  assert('sync_status 返回内容', text.includes('飞书凭证'), text.slice(0, 80));
  assert('sync_status 不是错误', call.result?.isError !== true);

  // 6. 未知方法应返回 -32601
  const unknown = await request('does/not/exist');
  assert('未知方法返回 -32601', unknown.error?.code === -32601, JSON.stringify(unknown).slice(0, 120));

  // 7. 未知工具应返回 isError（而不是崩掉）
  const badTool = await request('tools/call', { name: 'not_exist', arguments: {} });
  assert('未知工具返回 isError', badTool.result?.isError === true);
} catch (err) {
  failed += 1;
  console.log(`  [FAIL] 握手过程中抛出异常：${err.message}`);
} finally {
  child.stdin.end();
  child.kill();
}

console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
if (stderr.trim()) console.log(`stderr: ${stderr.trim()}`);
process.exit(failed === 0 ? 0 : 1);
