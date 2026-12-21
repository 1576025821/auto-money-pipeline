#!/usr/bin/env node
/**
 * 命令行工具（零依赖）：
 *   node src/cli.js doctor              检查配置与凭证连通性
 *   node src/cli.js sync --app <appToken> --table <tableId> --db <databaseId> --map "标题=标题,状态=Status"
 *   node src/cli.js sync-config         输出一份示例映射
 */
import { config, syncTable, syncStatusReport } from './core.js';

const args = process.argv.slice(2);
const cmd = args[0] || 'doctor';

function readKV(k, def = '') {
  const hit = args.find((a) => a.startsWith(`--${k}=`));
  return hit ? hit.split('=').slice(1).join('=') : def;
}

function parseMap(raw) {
  const out = {};
  for (const pair of (raw || '').split(',')) {
    if (!pair.trim()) continue;
    const [a, b] = pair.split('=');
    if (a && b) out[a.trim()] = b.trim();
  }
  return out;
}

async function doctor() {
  console.log('=== 配置检查 ===');
  console.log(`[--]  FEISHU_APP_ID     = ${config.feishuAppId ? '已配置' : '未配置'}`);
  console.log(`[--]  FEISHU_APP_SECRET = ${config.feishuAppSecret ? '已配置' : '未配置'}`);
  console.log(`[--]  NOTION_TOKEN      = ${config.notionToken ? '已配置' : '未配置'}`);
  console.log(`[--]  SYNC_DIRECTION    = ${config.syncDirection}`);
  console.log(`[--]  CONFLICT_STRATEGY = ${config.conflictStrategy}`);
  console.log('\n=== 连通性 ===');
  console.log(await syncStatusReport());
  console.log('\n提示：凭证不全时相关工具不可用，配置方法见 docs/配置说明.md');
}

async function sync() {
  const appToken = readKV('app');
  const tableId = readKV('table');
  const databaseId = readKV('db');
  const fieldMap = parseMap(readKV('map'));
  if (!appToken || !tableId || !databaseId || !Object.keys(fieldMap).length) {
    console.error('参数不足：--app --table --db --map 均为必填');
    process.exit(2);
  }
  const res = await syncTable({ appToken, tableId, databaseId, fieldMap });
  console.log(JSON.stringify(res, null, 2));
}

try {
  if (cmd === 'doctor') {
    await doctor();
  } else if (cmd === 'sync') {
    await sync();
  } else if (cmd === 'sync-config') {
    console.log('示例映射：--map "客户名称=Name,状态=Status,负责人=Owner"');
  } else {
    console.log('用法：node src/cli.js <doctor|sync|sync-config>');
  }
} catch (err) {
  console.error(`执行失败：${err.message}`);
  process.exit(1);
}
