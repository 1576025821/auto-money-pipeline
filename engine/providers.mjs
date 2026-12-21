/**
 * Provider 抽象层 —— 让虚拟公司接真实 LLM 与联网搜索，且无 key 时优雅降级。
 * 零依赖 · ESM · Node 18+（用全局 fetch）
 *
 * 设计原则：
 * 1. auto 模式按环境变量自动选后端：有 key 走真实 API，没有就走本地/情报缓存。
 * 2. 所有 provider 都返回统一结构，引擎无需关心后端是谁。
 * 3. LLM 输出强制解析为 JSON 对象；解析失败返回 null，引擎自动回退本地规则引擎。
 * 4. 绝不把 API key 打印到日志或状态导出里。
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const INTEL_PATH = fileURLToPath(new URL('./intel.json', import.meta.url));

// ---- 加载项目根 .env（幂等：不覆盖已存在的环境变量）----
// 此前 pipeline 依赖链没有任何模块调用 loadEnv()，导致 DEEPSEEK_API_KEY/
// DEEPSEEK_BASE_URL(免费额度网关 8790) 未注入，LLM 永远退化 local-rules。
try {
  const envPath = fileURLToPath(new URL('../.env', import.meta.url));
  if (existsSync(envPath)) {
    for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('export ')) line = line.slice(7).trim();
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const k = line.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!Object.prototype.hasOwnProperty.call(process.env, k)) process.env[k] = v;
    }
  }
} catch {}

// ---------------- 工具 ----------------
const env = (k) => (typeof process !== 'undefined' && process.env[k]) || '';
const has = (k) => Boolean(env(k));
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const round1 = (n) => Number(n.toFixed(1));

/** 从可能带 markdown 包裹 / 前后废话的文本里提取 JSON 对象 */
export function parseJSONObject(text) {
  if (text && typeof text === 'object') return text;
  if (typeof text !== 'string') return null;
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  s = s.slice(start, end + 1);
  try { return JSON.parse(s); } catch { return null; }
}

/** 安全 fetch：超时 + 不泄露 key 的错误信息 */
async function safeFetch(url, options = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------- 情报库 ----------------
export function loadIntel(path = INTEL_PATH) {
  if (!existsSync(path)) return null;
  try {
    const intel = JSON.parse(readFileSync(path, 'utf8'));
    const srcMap = new Map((intel.sources || []).map(s => [s.id, s]));
    return {
      ...intel,
      opportunities: (intel.opportunities || []).map(o => ({
        ...o,
        source: srcMap.get(o.sourceId) || null,
        origin: 'intel',
        live: false
      }))
    };
  } catch (e) {
    console.warn('[providers] intel.json 读取失败：', e.message);
    return null;
  }
}

/** 把实时搜索结果转成机会结构（保守默认评分，signal 用真实摘要） */
export function searchResultsToOpportunities(results, query = '') {
  return (results || []).map((r, i) => ({
    id: `live-${Date.now().toString(36)}-${i}`,
    title: (r.title || '未命名线索').slice(0, 90),
    category: '实时线索',
    demand: 6, skillFit: 7, competition: 6, speed: 6, risk: 3,
    startupCost: 100,
    keywords: query.split(/\s+/).filter(Boolean).slice(0, 5),
    signal: (r.snippet || r.content || '').slice(0, 240) || '来自实时搜索的机会线索',
    evidence: (r.snippet || '').slice(0, 200),
    source: { title: r.title, url: r.url, publisher: new URL(r.url || 'https://example.com').hostname, date: r.publishedAt || '' },
    origin: 'live_search',
    live: true,
    discoveredAt: new Date().toISOString()
  }));
}

// ---------------- 搜索 Provider ----------------
const SEARCH_BACKENDS = {
  async tavily({ query, limit, key }) {
    const res = await safeFetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: key, query, max_results: limit,
        search_depth: 'basic', include_answer: false
      })
    });
    const data = await res.json();
    return (data.results || []).map(r => ({ title: r.title, url: r.url, snippet: r.content }));
  },

  async serper({ query, limit, key }) {
    const res = await safeFetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': key },
      body: JSON.stringify({ q: query, num: limit })
    });
    const data = await res.json();
    return (data.organic || []).map(r => ({ title: r.title, url: r.link, snippet: r.snippet }));
  },

  async brave({ query, limit, key }) {
    const res = await safeFetch(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
      { headers: { 'X-Subscription-Token': key, 'Accept': 'application/json' } }
    );
    const data = await res.json();
    return (data.web?.results || []).map(r => ({ title: r.title, url: r.url, snippet: r.description }));
  },

  // 免费无 key 后端：DuckDuckGo HTML 端点（可能被限流，失败时静默降级）
  async ddg({ query, limit }) {
    const res = await safeFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OnePersonAI/1.0)' }
    });
    const html = await res.text();
    const out = [];
    const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html)) !== null && out.length < limit) {
      const strip = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").trim();
      let url = m[1];
      const u = url.match(/uddg=([^&]+)/);
      if (u) url = decodeURIComponent(u[1]);
      out.push({ title: strip(m[2]), url, snippet: strip(m[3]) });
    }
    return out;
  }
};

/**
 * 创建搜索 provider。
 * @param {{backend?: 'auto'|'tavily'|'serper'|'brave'|'ddg'|'none', maxResults?: number}} opts
 * @returns {{name: string, search: (query:string, limit?:number)=>Promise<Array>}}
 */
export function createSearchProvider(opts = {}) {
  const requested = opts.backend || env('SEARCH_BACKEND') || 'auto';
  const maxResults = opts.maxResults || 5;

  const pick = () => {
    if (requested === 'none') return null;
    if (requested !== 'auto') {
      const keyMap = { tavily: 'TAVILY_API_KEY', serper: 'SERPER_API_KEY', brave: 'BRAVE_API_KEY' };
      const key = has(keyMap[requested]) ? env(keyMap[requested]) : '';
      return { name: requested, key, fn: SEARCH_BACKENDS[requested] };
    }
    if (has('TAVILY_API_KEY')) return { name: 'tavily', key: env('TAVILY_API_KEY'), fn: SEARCH_BACKENDS.tavily };
    if (has('SERPER_API_KEY')) return { name: 'serper', key: env('SERPER_API_KEY'), fn: SEARCH_BACKENDS.serper };
    if (has('BRAVE_API_KEY')) return { name: 'brave', key: env('BRAVE_API_KEY'), fn: SEARCH_BACKENDS.brave };
    if (has('ENABLE_DDG_SEARCH')) return { name: 'ddg', key: '', fn: SEARCH_BACKENDS.ddg };
    return null; // 无 key 且未开启免费源 → 用情报缓存
  };

  const chosen = pick();
  return {
    name: chosen?.name || 'cache',
    live: Boolean(chosen),
    async search(query, limit = maxResults) {
      if (!chosen) return [];
      try {
        const results = await chosen.fn({ query, limit, key: chosen.key });
        return results.filter(r => r && r.title && r.url);
      } catch (e) {
        console.warn(`[search:${chosen.name}] 失败，降级到情报缓存：${e.message}`);
        return [];
      }
    }
  };
}

// ---------------- LLM Provider ----------------
const LLM_BACKENDS = {
  async openai({ messages, model, key, baseURL, temperature }) {
    const url = (baseURL || 'https://api.openai.com/v1').replace(/\/$/, '') + '/chat/completions';
    const res = await safeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({ model, messages, temperature, response_format: { type: 'json_object' } })
    }, 180000); // 推理型免费模型首字可能要 30-60s，放宽到 3 分钟
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
  },

  async anthropic({ messages, model, key, baseURL, temperature, maxTokens }) {
    const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
    const rest = messages.filter(m => m.role !== 'system');
    const res = await safeFetch((baseURL || 'https://api.anthropic.com/v1').replace(/\/$/, '') + '/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model, system, messages: rest,
        temperature, max_tokens: maxTokens || 2000
      })
    });
    const data = await res.json();
    return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  },

  // Ollama 本地模型：无需 key，适合隐私敏感 / 零成本场景
  async ollama({ messages, model, baseURL, temperature }) {
    const url = (baseURL || 'http://localhost:11434').replace(/\/$/, '') + '/api/chat';
    const res = await safeFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, temperature, stream: false, format: 'json' })
    });
    const data = await res.json();
    return data.message?.content || '';
  }
};

const LLM_ENV = {
  openai:    { key: 'OPENAI_API_KEY',    model: 'OPENAI_MODEL',    base: 'OPENAI_BASE_URL' },
  deepseek:  { key: 'DEEPSEEK_API_KEY',  model: 'DEEPSEEK_MODEL',  base: 'DEEPSEEK_BASE_URL' },
  anthropic: { key: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL', base: 'ANTHROPIC_BASE_URL' },
  ollama:    { key: null,                model: 'OLLAMA_MODEL',    base: 'OLLAMA_BASE_URL' }
};

/** 为某个角色生成结构化输出的系统提示与字段要求 */
const ROLE_SCHEMAS = {
  scout: '返回 {"opportunities":[{"id","title","category","demand","skillFit","competition","speed","risk","startupCost","keywords":[],"signal","evidence"}]}，评分 1-10，startupCost 为美元数字。',
  ceo: '返回 {"choice":{"id":...},"reason":"..."}，choice.id 必须来自输入候选的 id。',
  product: '返回 {"prd":{"target":"...","features":["..."],"mvpScope":"...","pricing":{"free","pro","team"}},"revision":数字}。',
  finance: '返回 {"verdict":"GO 或 NO-GO","details":{"startupCost","monthlyCost","price","targetCustomers","breakEvenMonths","note"}}。',
  security: '返回 {"verdict":"PASS 或 REVISE 或 BLOCK","issues":["..."],"revision":数字}。',
  dev: '返回 {"plan":{"stack":"...","tasks":["..."],"estimateHours":数字}}。',
  ops: '返回 {"plan":{"channels":["..."],"content":["..."],"experiment":"..."}}。'
};

/**
 * 创建 LLM provider。
 * @param {{backend?:'auto'|'openai'|'deepseek'|'anthropic'|'ollama'|'none'}} opts
 * @returns {{name:string, model:string, live:boolean, think:(ctx)=>Promise<object|null>}}
 */
export function createLLMProvider(opts = {}) {
  const requested = opts.backend || env('LLM_BACKEND') || 'auto';
  const temperature = Number(env('LLM_TEMPERATURE') || 0.3);

  const pick = () => {
    if (requested === 'none') return null;
    if (requested === 'ollama') {
      return { name: 'ollama', driver: 'ollama', key: '', model: env('OLLAMA_MODEL') || 'qwen2.5:7b', base: env('OLLAMA_BASE_URL') || '' };
    }
    if (requested !== 'auto') {
      const cfg = LLM_ENV[requested];
      if (!cfg) throw new Error(`未知 LLM 后端：${requested}`);
      const key = cfg.key ? env(cfg.key) : '';
      if (cfg.key && !key) return null;
      return { name: requested, driver: requested === 'deepseek' ? 'openai' : requested, key, model: env(cfg.model) || defaultModel(requested), base: env(cfg.base) || defaultBase(requested) };
    }
    for (const name of ['openai', 'deepseek', 'anthropic']) {
      const cfg = LLM_ENV[name];
      if (has(cfg.key)) {
        return { name, driver: name === 'deepseek' ? 'openai' : name, key: env(cfg.key), model: env(cfg.model) || defaultModel(name), base: env(cfg.base) || defaultBase(name) };
      }
    }
    if (has('OLLAMA_MODEL') || has('ENABLE_OLLAMA')) {
      return { name: 'ollama', driver: 'ollama', key: '', model: env('OLLAMA_MODEL') || 'qwen2.5:7b', base: env('OLLAMA_BASE_URL') || '' };
    }
    return null;
  };

  const chosen = pick();
  return {
    name: chosen?.name || 'local-rules',
    model: chosen?.model || 'deterministic',
    live: Boolean(chosen),
    async think({ role, roleInfo, task, context }) {
      if (!chosen) return null;
      const system = [
        `你是「${roleInfo?.name || role}」，职责：${roleInfo?.duty || '完成分配的任务'}。`,
        '你是虚拟公司中的一个 Agent，输出必须能被程序解析。',
        '只输出一个 JSON 对象，不要输出任何解释性文字或 markdown 代码块。',
        ROLE_SCHEMAS[role] || '返回结构化 JSON 对象。',
        '不要承诺收益、不要要求代管资金或密钥、不要输出涉及违法违规的内容。'
      ].join('\n');
      const user = `任务：${task}\n上下文：${JSON.stringify(context || {})}`;
      try {
        const raw = await LLM_BACKENDS[chosen.driver]({
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          model: chosen.model, key: chosen.key, baseURL: chosen.base, temperature
        });
        const parsed = parseJSONObject(raw);
        if (!parsed) console.warn(`[llm:${chosen.name}] 输出不是合法 JSON，回退本地规则`);
        return parsed;
      } catch (e) {
        console.warn(`[llm:${chosen.name}] 调用失败，回退本地规则：${e.message}`);
        return null;
      }
    }
  };
}

function defaultModel(name) {
  return { openai: 'gpt-4o-mini', deepseek: 'deepseek-chat', anthropic: 'claude-3-5-haiku-latest' }[name] || 'gpt-4o-mini';
}
function defaultBase(name) {
  return { openai: 'https://api.openai.com/v1', deepseek: 'https://api.deepseek.com', anthropic: 'https://api.anthropic.com/v1' }[name] || '';
}

// ---------------- 组合：机会发现源 ----------------
/**
 * 创建机会发现函数：优先实时搜索，失败/无 key 时用 intel.json 缓存。
 * @returns {{describe:()=>string, discover:(opts)=>Promise<{opportunities:Array, source:string, live:boolean}>}}
 */
export function createOpportunitySource({ search, intel = null, queries = [] } = {}) {
  const intelData = intel || loadIntel();
  const defaultQueries = queries.length ? queries : [
    '2026 solopreneur AI micro SaaS ideas verified MRR',
    'indie developer MCP server monetization 2026',
    '一人公司 AI 工具 变现 需求 2026'
  ];

  return {
    describe() {
      return `搜索=${search?.name || 'cache'}，情报库=${intelData ? intelData.opportunities.length + ' 条' : '无'}`;
    },
    async discover({ cycle = 1 } = {}) {
      // 每轮换一个查询角度，避免重复
      const query = defaultQueries[(cycle - 1) % defaultQueries.length];
      const live = search ? await search.search(query) : [];
      const mapped = live.length > 0 ? searchResultsToOpportunities(live, query) : [];
      const cached = intelData?.opportunities || [];

      // 合并去重：实时线索优先，情报库保底（按标题判重）
      const seen = new Set();
      const merged = [];
      for (const o of [...mapped, ...cached]) {
        const key = (o.title || '').trim().toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        merged.push(o);
      }
      const source = mapped.length > 0 ? `live:${search.name}+intel-cache` : 'intel-cache';
      return { opportunities: merged, source, live: mapped.length > 0, query, liveCount: mapped.length };
    }
  };
}

export default { createSearchProvider, createLLMProvider, createOpportunitySource, loadIntel, parseJSONObject };
