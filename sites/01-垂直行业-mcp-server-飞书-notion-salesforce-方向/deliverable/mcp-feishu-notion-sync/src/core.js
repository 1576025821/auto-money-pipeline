/**
 * 核心能力层（零依赖）
 * ---------------------------------------------------------------
 * MCP 协议层（index.js）与命令行（cli.js）共用这一份实现，
 * 保证「Agent 调用」与「手动跑同步」走的是同一套逻辑、同一份配置。
 *
 * 只用 Node.js 内置能力：fetch / fs / path。不需要 npm install。
 * 运行环境：Node.js >= 18
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------- 极简 .env 加载

export function loadEnv(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return {};
  const loaded = {};
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    loaded[key] = val;
    if (!process.env[key]) process.env[key] = val;
  }
  return loaded;
}

loadEnv();

// ---------------------------------------------------------------- 配置

export const config = {
  feishuAppId: process.env.FEISHU_APP_ID || '',
  feishuAppSecret: process.env.FEISHU_APP_SECRET || '',
  feishuBase: process.env.FEISHU_BASE_URL || 'https://open.feishu.cn/open-apis',
  notionToken: process.env.NOTION_TOKEN || '',
  notionBase: process.env.NOTION_BASE_URL || 'https://api.notion.com/v1',
  syncDirection: process.env.SYNC_DIRECTION || 'both',
  conflictStrategy: process.env.CONFLICT_STRATEGY || 'newer_wins',
};

export function requireEnv(keys) {
  const missing = keys.filter((k) => !config[k]);
  if (missing.length) {
    throw new Error(
      `缺少必要配置：${missing.join(', ')}。请在 .env 中配置后重启（参考 docs/配置说明.md）。`
    );
  }
}

// ---------------------------------------------------------------- 输出助手

export const ok = (text) => ({ content: [{ type: 'text', text }] });
export const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

// ---------------------------------------------------------------- HTTP 封装

async function httpJson(url, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`接口返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status}：${data?.message || data?.error?.message || text.slice(0, 200)}`
    );
  }
  return data;
}

// ---------------------------------------------------------------- 飞书鉴权

let feishuToken = null;
let feishuTokenExpiry = 0;

export async function getFeishuToken() {
  requireEnv(['feishuAppId', 'feishuAppSecret']);
  // 提前 60s 过期，避免边界情况下拿到已失效的 token
  if (feishuToken && Date.now() < feishuTokenExpiry - 60000) return feishuToken;
  const data = await httpJson(`${config.feishuBase}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    body: { app_id: config.feishuAppId, app_secret: config.feishuAppSecret },
  });
  if (data.code !== 0) throw new Error(`飞书鉴权失败（code ${data.code}）：${data.msg}`);
  feishuToken = data.tenant_access_token;
  feishuTokenExpiry = Date.now() + data.expire * 1000;
  return feishuToken;
}

export async function fsGet(p, params = {}) {
  const token = await getFeishuToken();
  const url = new URL(`${config.feishuBase}${p}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const data = await httpJson(url.toString(), { headers: { Authorization: `Bearer ${token}` } });
  if (data.code !== 0) throw new Error(`飞书接口错误（${p}，code ${data.code}）：${data.msg}`);
  return data.data;
}

export async function fsPost(p, body) {
  const token = await getFeishuToken();
  const data = await httpJson(`${config.feishuBase}${p}`, {
    method: 'POST',
    body,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (data.code !== 0) throw new Error(`飞书接口错误（${p}，code ${data.code}）：${data.msg}`);
  return data.data;
}

// ---------------------------------------------------------------- Notion 请求

export async function notionReq(method, p, body) {
  requireEnv(['notionToken']);
  return httpJson(`${config.notionBase}${p}`, {
    method,
    body,
    headers: {
      Authorization: `Bearer ${config.notionToken}`,
      'Notion-Version': '2022-06-28',
    },
  });
}

// ---------------------------------------------------------------- 飞书能力

export async function feishuReadDoc(docToken) {
  const blocks = await fsGet(`/docx/v1/documents/${docToken}/blocks`, { page_size: 200 });
  const lines = [];
  const textOf = (b) =>
    (b.text?.elements || []).map((e) => e.text_run?.content || '').join('');
  for (const block of blocks.items || []) {
    const t = textOf(block);
    if (t.trim()) lines.push(t);
    // 标题（3）/ 列表（12）下钻一层，避免漏掉子项
    if (block.block_type === 3 || block.block_type === 12) {
      const kids = await fsGet(`/docx/v1/documents/${docToken}/blocks/${block.block_id}/children`);
      for (const k of kids.items || []) {
        const kt = textOf(k);
        if (kt.trim()) lines.push('  ' + kt);
      }
    }
  }
  return lines.join('\n');
}

export async function feishuAppendDoc(docToken, content) {
  const blocks = String(content)
    .split('\n')
    .filter((l) => l.length)
    .map((line) => ({
      block_type: 2,
      text: { elements: [{ text_run: { content: line } }] },
    }));
  const res = await fsPost(`/docx/v1/documents/${docToken}/blocks/${docToken}/children`, {
    children: blocks,
    index: 0,
  });
  return res?.children?.length ?? blocks.length;
}

export async function feishuSearch(query, pageSize = 20) {
  const res = await fsPost('/suite/docs-api/search/object', { query, page_size: pageSize });
  return res?.docs_entities || [];
}

export async function feishuListRecords(appToken, tableId, pageSize = 100) {
  const res = await fsPost(
    `/bitable/v1/apps/${appToken}/tables/${tableId}/records/search`,
    { page_size: pageSize }
  );
  return res?.items || [];
}

export async function feishuCreateRecord(appToken, tableId, fields) {
  const res = await fsPost(`/bitable/v1/apps/${appToken}/tables/${tableId}/records`, { fields });
  return res?.record;
}

// ---------------------------------------------------------------- Notion 能力

export async function notionQuery(databaseId, filter) {
  const body = { page_size: 50 };
  if (filter) body.filter = filter;
  const data = await notionReq('POST', `/databases/${databaseId}/query`, body);
  return data.results || [];
}

export async function notionCreatePage(databaseId, properties) {
  return notionReq('POST', '/pages', { parent: { database_id: databaseId }, properties });
}

export async function notionUpdatePage(pageId, properties) {
  return notionReq('PATCH', `/pages/${pageId}`, { properties });
}

export async function notionGetPage(pageId) {
  return notionReq('GET', `/pages/${pageId}`);
}

export function notionBlocksToText(blocks) {
  return (blocks || [])
    .map((b) => {
      const t = b[b.type];
      if (!t) return '';
      const rich = t.rich_text || t.title || [];
      return rich.map((r) => r.plain_text || r.text?.content || '').join('');
    })
    .filter(Boolean)
    .join('\n');
}

export async function notionPageToText(pageId) {
  const data = await notionReq('GET', `/blocks/${pageId}/children?page_size=200`);
  return notionBlocksToText(data.results);
}

// ---------------------------------------------------------------- 双向同步

function pickNewer(a, b) {
  return Date.parse(b || 0) > Date.parse(a || 0) ? 'notion' : 'feishu';
}

/**
 * 飞书多维表格 → Notion 数据库 单向同步。
 * 冲突策略由 CONFLICT_STRATEGY 控制：
 *   newer_wins（默认）/ feishu_wins / notion_wins
 * 冲突不会被静默丢弃，统一记录进 result.conflicts。
 */
export async function syncTable({ appToken, tableId, databaseId, fieldMap }) {
  if (!fieldMap || !Object.keys(fieldMap).length) {
    throw new Error('缺少字段映射 fieldMap，形如 {"客户名称":"Name","状态":"Status"}。');
  }
  const records = await feishuListRecords(appToken, tableId);
  const pages = await notionQuery(databaseId);
  const result = { created: 0, updated: 0, skipped: 0, conflicts: [], items: [] };
  const key = fieldMap.__key__ || '标题';

  for (const rec of records) {
    const v = rec.fields?.[key];
    const page = pages.find((p) => {
      const title = (p.properties?.[key]?.title || []).map((t) => t.plain_text).join('');
      return v && title && String(v).includes(title);
    });

    const props = {};
    for (const [fk, nk] of Object.entries(fieldMap)) {
      if (fk.startsWith('__')) continue;
      const val = rec.fields?.[fk];
      props[nk] =
        val === undefined || val === null
          ? { title: [] }
          : { title: [{ text: { content: String(val).slice(0, 1900) } }] };
    }

    if (!page) {
      await notionCreatePage(databaseId, props);
      result.created += 1;
      result.items.push({ action: 'created', feishuRecordId: rec.record_id });
      continue;
    }

    const feishuTime = rec.last_modified_time || rec.created_time;
    const notionTime = page.last_edited_time;
    let write;
    if (config.conflictStrategy === 'feishu_wins') write = true;
    else if (config.conflictStrategy === 'notion_wins') write = false;
    else write = pickNewer(feishuTime, notionTime) === 'feishu';

    if (write) {
      await notionUpdatePage(page.id, props);
      result.updated += 1;
      result.items.push({ action: 'updated', pageId: page.id });
    } else {
      result.skipped += 1;
      result.conflicts.push({ pageId: page.id, feishuTime, notionTime });
    }
  }
  return result;
}

// ---------------------------------------------------------------- 工具定义

export const TOOLS = [
  {
    name: 'feishu_read_doc',
    description:
      '读取飞书文档（docx）内容并返回纯文本。适合把飞书知识库喂给 Agent，或让 Agent 总结飞书会议纪要。',
    inputSchema: {
      type: 'object',
      properties: {
        docToken: { type: 'string', description: '飞书文档 token，URL 中 /docx/ 后面的那串 ID' },
      },
      required: ['docToken'],
    },
  },
  {
    name: 'feishu_append_doc',
    description: '向飞书文档追加内容（每行一个段落）。用于让 Agent 把结论/待办自动写回飞书。',
    inputSchema: {
      type: 'object',
      properties: {
        docToken: { type: 'string' },
        content: { type: 'string', description: '要追加的文本，支持换行分段' },
      },
      required: ['docToken', 'content'],
    },
  },
  {
    name: 'feishu_search_docs',
    description: '在飞书云文档中按关键词搜索，返回匹配的文档列表。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        pageSize: { type: 'number', description: '默认 20' },
      },
      required: ['query'],
    },
  },
  {
    name: 'feishu_list_bitable_records',
    description: '读取飞书多维表格（bitable）某个数据表的全部记录，常用于同步 CRM/工单数据。',
    inputSchema: {
      type: 'object',
      properties: {
        appToken: { type: 'string' },
        tableId: { type: 'string' },
        pageSize: { type: 'number', description: '默认 100' },
      },
      required: ['appToken', 'tableId'],
    },
  },
  {
    name: 'feishu_create_bitable_record',
    description: '向飞书多维表格新增一条记录。',
    inputSchema: {
      type: 'object',
      properties: {
        appToken: { type: 'string' },
        tableId: { type: 'string' },
        fields: { type: 'object', description: '字段名到字段值的映射' },
      },
      required: ['appToken', 'tableId', 'fields'],
    },
  },
  {
    name: 'notion_query_database',
    description: '查询 Notion 数据库里的页面，可选传入 Notion filter 过滤。',
    inputSchema: {
      type: 'object',
      properties: {
        databaseId: { type: 'string' },
        filter: { type: 'object', description: '标准 Notion filter 对象，可选' },
      },
      required: ['databaseId'],
    },
  },
  {
    name: 'notion_create_page',
    description: '在 Notion 数据库中新建一个页面。',
    inputSchema: {
      type: 'object',
      properties: {
        databaseId: { type: 'string' },
        properties: { type: 'object' },
      },
      required: ['databaseId', 'properties'],
    },
  },
  {
    name: 'notion_update_page',
    description: '更新 Notion 页面的属性。',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'string' },
        properties: { type: 'object' },
      },
      required: ['pageId', 'properties'],
    },
  },
  {
    name: 'notion_read_page',
    description: '读取 Notion 页面内容并返回纯文本。',
    inputSchema: {
      type: 'object',
      properties: { pageId: { type: 'string' } },
      required: ['pageId'],
    },
  },
  {
    name: 'sync_feishu_to_notion',
    description:
      '执行飞书多维表格 → Notion 数据库的同步。按字段映射写入，冲突按 CONFLICT_STRATEGY 处理（默认按最后修改时间，并保留冲突记录）。',
    inputSchema: {
      type: 'object',
      properties: {
        appToken: { type: 'string' },
        tableId: { type: 'string' },
        databaseId: { type: 'string' },
        fieldMap: {
          type: 'object',
          description:
            '飞书字段名 → Notion 属性名 的映射，例如 {"客户名称":"Name","状态":"Status"}',
        },
      },
      required: ['appToken', 'tableId', 'databaseId', 'fieldMap'],
    },
  },
  {
    name: 'sync_status',
    description:
      '诊断当前 MCP Server 的配置状态：检查飞书/Notion 凭证是否可用、读取当前同步策略。不消耗业务数据。',
    inputSchema: { type: 'object', properties: {} },
  },
];

// ---------------------------------------------------------------- 工具执行

export async function callTool(name, args = {}) {
  switch (name) {
    case 'feishu_read_doc':
      return ok(await feishuReadDoc(args.docToken));

    case 'feishu_append_doc': {
      const n = await feishuAppendDoc(args.docToken, args.content);
      return ok(`已向飞书文档追加 ${n} 个段落。`);
    }

    case 'feishu_search_docs': {
      const docs = await feishuSearch(args.query, args.pageSize || 20);
      const lines = docs.map(
        (d) => `- ${d.title} | token=${d.doc_token || d.obj_token} | url=${d.url || ''}`
      );
      return ok(lines.length ? lines.join('\n') : '没有匹配到文档。');
    }

    case 'feishu_list_bitable_records': {
      const recs = await feishuListRecords(args.appToken, args.tableId, args.pageSize || 100);
      return ok(JSON.stringify(recs, null, 2));
    }

    case 'feishu_create_bitable_record': {
      const rec = await feishuCreateRecord(args.appToken, args.tableId, args.fields);
      return ok(`已创建多维表格记录：${rec?.record_id || ''}`);
    }

    case 'notion_query_database': {
      const rows = await notionQuery(args.databaseId, args.filter);
      return ok(JSON.stringify(rows, null, 2));
    }

    case 'notion_create_page': {
      const page = await notionCreatePage(args.databaseId, args.properties);
      return ok(`已创建 Notion 页面：${page?.url || page?.id}`);
    }

    case 'notion_update_page': {
      const page = await notionUpdatePage(args.pageId, args.properties);
      return ok(`已更新 Notion 页面：${page?.id}`);
    }

    case 'notion_read_page':
      return ok(await notionPageToText(args.pageId));

    case 'sync_feishu_to_notion': {
      const res = await syncTable(args);
      return ok(
        `同步完成：新增 ${res.created}，更新 ${res.updated}，跳过 ${res.skipped}，冲突 ${res.conflicts.length}。\n` +
          JSON.stringify(res.items, null, 2)
      );
    }

    case 'sync_status':
      return ok(await syncStatusReport());

    default:
      return fail(`未知工具：${name}`);
  }
}

export async function syncStatusReport() {
  const lines = [
    `飞书凭证：${config.feishuAppId && config.feishuAppSecret ? '已配置' : '未配置'}`,
    `Notion 凭证：${config.notionToken ? '已配置' : '未配置'}`,
    `同步方向：${config.syncDirection}`,
    `冲突策略：${config.conflictStrategy}`,
  ];
  if (config.feishuAppId && config.feishuAppSecret) {
    try {
      await getFeishuToken();
      lines.push('飞书鉴权：通过');
    } catch (e) {
      lines.push(`飞书鉴权：失败（${e.message}）`);
    }
  }
  if (config.notionToken) {
    try {
      await notionReq('GET', '/users/me');
      lines.push('Notion 鉴权：通过');
    } catch (e) {
      lines.push(`Notion 鉴权：失败（${e.message}）`);
    }
  }
  return lines.join('\n');
}
