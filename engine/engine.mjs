/**
 * Agent Company Engine —— 多 Agent 虚拟公司核心引擎
 * 零依赖 · ESM · Node 18+
 *
 * 设计原则（也是硬约束）：
 * 1. 自动化的是「研究 / 讨论 / 分工 / 产出 / 迭代」，不是「花钱 / 签约 / 发布」。
 * 2. 凡涉及资金支出、对外发布、用户数据、法律承诺，一律生成人工审批请求并暂停，
 *    引擎绝不自动执行 —— 这是刻意的、不可关闭的安全边界。
 * 3. 每个动作都产生可追溯事件（Event），状态可完整导出，便于审计。
 * 4. 默认用确定性规则引擎产出结构化结果（离线可跑）；可通过 setLLMAdapter 接入真实 LLM。
 */

// ---------------- 角色定义 ----------------
export const ROLES = {
  ceo: {
    id: 'ceo', name: 'CEO / 编排器', icon: '◆',
    duty: '评估机会、分配任务、推动项目跨阶段、汇总决策',
    skills: ['prioritization', 'orchestration', 'decision']
  },
  scout: {
    id: 'scout', name: '调研员', icon: '◎',
    duty: '全网搜索机会、收集需求与竞品信号、给出原始线索',
    skills: ['web_search', 'trend_scan', 'competitor_analysis']
  },
  product: {
    id: 'product', name: '产品经理', icon: '▣',
    duty: '把机会转成 PRD：目标用户、功能范围、定价、MVP 边界',
    skills: ['prd', 'positioning', 'pricing', 'mvp_scoping']
  },
  finance: {
    id: 'finance', name: '财务', icon: '▤',
    duty: '测算成本收益、盈亏平衡点、给出 GO / NO-GO 与预算上限',
    skills: ['cost_model', 'break_even', 'roi', 'budget']
  },
  security: {
    id: 'security', name: '安全审核', icon: '⬡',
    duty: '审查合规与数据风险、指出隐患、要求修订、有一票否决权',
    skills: ['risk_audit', 'compliance', 'data_privacy', 'veto']
  },
  dev: {
    id: 'dev', name: '开发工程师', icon: '⌘',
    duty: '拆解 MVP 任务、产出实现计划与代码骨架、修复审核问题',
    skills: ['architecture', 'coding', 'testing', 'refactor']
  },
  ops: {
    id: 'ops', name: '运营增长', icon: '◈',
    duty: '制定获客渠道、内容计划、增长实验与迭代反馈',
    skills: ['growth', 'content', 'channels', 'analytics']
  }
};

// ---------------- 机会种子库 ----------------
// 说明：离线演示用的结构化线索。接入真实搜索后，scout 会用同结构产出替换它。
export const OPPORTUNITY_SEEDS = [
  {
    id: 'opp-llm-cost',
    title: 'LLM 上下文压缩与成本优化 MCP 工具',
    category: '开发者工具',
    demand: 8, skillFit: 9, competition: 4, speed: 8, risk: 2,
    startupCost: 85,
    keywords: ['mcp', 'llm', 'token', 'api成本', '开发者'],
    signal: 'Agent 生态扩张，调用量上涨，开发者开始关注 token 成本'
  },
  {
    id: 'opp-vertical-ai',
    title: '垂直行业 AI 客服知识库插件',
    category: 'SaaS 插件',
    demand: 7, skillFit: 8, competition: 6, speed: 6, risk: 3,
    startupCost: 200,
    keywords: ['saas', '客服', 'rag', '知识库', '订阅'],
    signal: '中小商家需要低成本客服自动化，愿意为插件付费'
  },
  {
    id: 'opp-content-factory',
    title: '短视频脚本批量生成与分镜工具',
    category: '内容工具',
    demand: 8, skillFit: 7, competition: 8, speed: 7, risk: 3,
    startupCost: 120,
    keywords: ['内容', '短视频', '脚本', '自媒体', '生成'],
    signal: '自媒体需求旺盛但同质化严重，需差异化定位'
  },
  {
    id: 'opp-data-scrape',
    title: '电商竞品价格监控与抓取服务',
    category: '数据服务',
    demand: 7, skillFit: 8, competition: 5, speed: 6, risk: 8,
    startupCost: 150,
    keywords: ['爬虫', '电商', '价格监控', '数据'],
    signal: '需求明确，但涉及平台条款与数据合规，风险偏高'
  },
  {
    id: 'opp-invoice-bot',
    title: '小微企业发票与记账自动化助手',
    category: '财税工具',
    demand: 6, skillFit: 6, competition: 5, speed: 5, risk: 9,
    startupCost: 300,
    keywords: ['财务', '发票', '记账', '税务'],
    signal: '刚需但强监管，涉及财税数据，合规门槛高'
  },
  {
    id: 'opp-dev-doc',
    title: '开源项目文档自动生成与多语翻译 CLI',
    category: '开发者工具',
    demand: 6, skillFit: 9, competition: 3, speed: 7, risk: 1,
    startupCost: 50,
    keywords: ['文档', 'cli', '翻译', '开源', '开发者'],
    signal: '竞争小、技术匹配高，适合快速验证付费意愿'
  }
];

// ---------------- 工具函数 ----------------
const nowISO = () => new Date().toISOString();
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const round = (n, d = 1) => Number(n.toFixed(d));
function uid(prefix) {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

// 深度合并：LLM 输出优先，本地规则结果补齐缺失字段（防止 LLM 漏字段导致崩溃）
function mergeDeep(base, patch) {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(patch)) return patch;
  if (typeof patch !== 'object' || typeof base !== 'object' || base === null) return patch;
  const out = { ...base };
  for (const k of Object.keys(patch)) {
    out[k] = (patch[k] && typeof patch[k] === 'object' && !Array.isArray(patch[k]))
      ? mergeDeep(base[k] || {}, patch[k])
      : patch[k];
  }
  return out;
}

// 规范化 LLM 的结论字段，容错中英文/大小写
function normalizeVerdict(v) {
  if (typeof v !== 'string') return v;
  const s = v.trim().toUpperCase();
  // 否定词必须先判，否则「不通过/不批准」会被「通过/批准」误匹配
  if (/一票否决|BLOCK|阻断/.test(s)) return 'BLOCK';
  if (/不通过|NO[-_ ]?GO|否决|拒绝|不可行/.test(s)) return 'NO-GO';
  if (/REVISE|修订|整改|需修改/.test(s)) return 'REVISE';
  if (/PASS|通过|批准/.test(s)) return 'PASS';
  if (/^GO$|可行/.test(s)) return 'GO';
  return v;
}

// 机会综合评分：需求/匹配/速度正向，竞争/风险/成本负向
export function scoreOpportunity(o) {
  const raw = o.demand * 1.2 + o.skillFit * 1.3 + o.speed * 1.0
    - o.competition * 0.6 - o.risk * 0.9 - Math.min(o.startupCost / 100, 3) * 0.8;
  return round(clamp(raw, 0, 40), 2);
}

// ---------------- Company 类 ----------------
export class Company {
  constructor(config = {}) {
    this.config = {
      name: config.name || 'OnePersonAI',
      maxDebateRounds: config.maxDebateRounds || 3,
      approvalThresholdUSD: config.approvalThresholdUSD || 100,
      cycleHours: config.cycleHours || 1,
      seed: config.seed ?? 42,
      ...config
    };
    this.llmAdapter = null;
    this.opportunitySource = null;
    this.intelMeta = { source: 'seed', live: false, describe: '内置种子库（离线演示）' };
    this.events = [];
    this.approvals = [];
    this.opportunities = [];
    this.projects = [];
    this.tasks = [];
    this.discussions = [];
    this.metrics = { cycles: 0, ideasScanned: 0, projectsCreated: 0, tasksDone: 0, approvalsPending: 0 };
    this._rng = this.config.seed;
    this._log('system', '公司已创立', {
      roles: Object.keys(ROLES).length,
      approvalThresholdUSD: this.config.approvalThresholdUSD,
      humanApprovalEnforced: true
    });
  }

  // 可复现的伪随机（便于测试与回放）
  _rand() {
    this._rng = (this._rng * 1664525 + 1013904223) % 4294967296;
    return this._rng / 4294967296;
  }

  // 事件日志：所有动作可追溯
  _log(agentId, message, data = {}) {
    const ev = {
      id: uid('ev'), ts: nowISO(), cycle: this.metrics.cycles,
      agent: agentId, agentName: ROLES[agentId]?.name || agentId,
      message, data
    };
    this.events.push(ev);
    return ev;
  }

  // 接入真实 LLM：fn({role, task, context}) => Promise<object|string|null>
  setLLMAdapter(fn) {
    this.llmAdapter = typeof fn === 'function' ? fn : null;
    this._log('system', this.llmAdapter ? '已接入 LLM 适配器' : '已断开 LLM 适配器');
  }

  // 接入机会发现源（实时搜索 + 情报库），无则回退种子库
  setOpportunitySource(src) {
    this.opportunitySource = src || null;
    this.intelMeta = src
      ? { source: src.describe ? src.describe() : 'custom', live: true, describe: src.describe ? src.describe() : '自定义情报源' }
      : { source: 'seed', live: false, describe: '内置种子库（离线演示）' };
    this._log('system', `情报源：${this.intelMeta.describe}`);
  }

  async _think(role, task, context) {
    const local = () => this._localThink(role, task, context);
    if (this.llmAdapter) {
      try {
        const raw = await this.llmAdapter({ role, roleInfo: ROLES[role], task, context });
        if (raw) {
          // provider 已解析成对象；字符串则做一次 JSON 提取
          let parsed = raw;
          if (typeof raw === 'string') {
            const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/i) || raw.match(/(\{[\s\S]*\})/);
            if (m) { try { parsed = JSON.parse(m[1]); } catch { parsed = null; } }
          }
          if (parsed && typeof parsed === 'object') {
            const merged = mergeDeep(local(), parsed);
            if (merged.verdict) merged.verdict = normalizeVerdict(merged.verdict);
            return merged;
          }
        }
      } catch (e) {
        this._log(role, 'LLM 调用失败，回退到本地规则引擎', { error: String(e.message || e) });
      }
    }
    return local();
  }

  // 本地确定性"思考"：产出结构化内容，离线可跑
  _localThink(role, task, context) {
    const o = context.opportunity || {};
    switch (role) {
      case 'scout':
        return { opportunities: context.discovered?.opportunities?.length ? context.discovered.opportunities : OPPORTUNITY_SEEDS };
      case 'ceo':
        return { choice: context.ranked?.[0] || null };
      case 'product': {
        const angle = o.keywords?.slice(0, 3).join(' / ') || '通用';
        return {
          prd: {
            target: `需要「${angle}」的独立开发者与小微团队`,
            features: [
              `核心：围绕 ${o.title} 的最小可用能力`,
              '一键接入：零配置 / 单文件 / 无需 API Key 即可试用',
              '可观测：结果可导出、可对比、可追溯',
              '付费点：用量计费 + 团队版订阅'
            ],
            mvpScope: '2 周内可交付的单功能闭环，不做平台化',
            pricing: { free: '$0 限次试用', pro: '$19/月', team: '$49/月' }
          },
          revision: context.revision || 0
        };
      }
      case 'finance': {
        const price = 19, targetMRR = 1000;
        const customers = Math.ceil(targetMRR / price);
        const breakEvenMonths = round(o.startupCost / 85, 1);
        return {
          verdict: o.risk >= 8 ? 'NO-GO' : 'GO',
          details: {
            startupCost: o.startupCost,
            monthlyCost: 85,
            price,
            targetCustomers: customers,
            breakEvenMonths,
            note: o.risk >= 8
              ? '合规风险过高，建议放弃或改做无数据接触的替代方案'
              : `约 ${customers} 个付费用户可达 $${targetMRR} MRR，启动成本低，建议小额验证`
          }
        };
      }
      case 'security': {
        const issues = [];
        if (o.risk >= 8) issues.push('涉及高监管数据（财税/爬取/支付），需法务确认');
        if (/数据|用户|支付|发票|爬虫|客服|知识库/.test(o.title)) issues.push('涉及用户数据处理，需最小化采集并明示用途');
        if (o.competition >= 7) issues.push('赛道拥挤，需说明差异化与数据合规边界');
        const rev = context.revision || 0;
        // 中等风险或首轮命中问题：要求修订，驱动 Agent 间讨论循环
        const needsRevision = o.risk >= 8 || (issues.length > 0 && rev === 0);
        if (issues.length === 0) issues.push('未发现阻断性风险；仍需：不存储密钥、不代管资金、对外发布前人工复核');
        return {
          verdict: o.risk >= 8 ? 'BLOCK' : (needsRevision ? 'REVISE' : 'PASS'),
          issues,
          revision: rev
        };
      }
      case 'dev': {
        return {
          plan: {
            stack: o.category === '开发者工具' ? 'TypeScript / Node.js，零依赖核心' : 'Web + 轻量后端',
            tasks: [
              'T1 需求冻结与接口定义',
              'T2 核心逻辑实现（含单元测试）',
              'T3 边界与异常处理',
              'T4 最小可用界面 / CLI',
              'T5 端到端自测与示例'
            ],
            estimateHours: 10 + Math.round(o.skillFit)
          }
        };
      }
      case 'ops': {
        return {
          plan: {
            channels: ['产品社区（Reddit / HN / 少数派）', '开发者 SEO 长尾页', 'MCP/插件目录分发'],
            content: ['3 篇问题解决型文章', '1 个 60 秒演示视频', '1 份可复用模板'],
            experiment: '先免费工具引流 → 用量到阈值引导付费，观察 14 天转化率'
          }
        };
      }
      default:
        return { ok: true };
    }
  }

  // 生成人工审批请求（引擎到此暂停，绝不自动执行）
  _requestApproval(type, reason, payload) {
    const ap = {
      id: uid('appr'), type, reason, payload,
      status: 'PENDING', createdAt: nowISO(),
      note: '此项需人工确认。引擎不会自动执行资金支出、对外发布或数据处理。'
    };
    this.approvals.push(ap);
    this.metrics.approvalsPending++;
    this._log('ceo', `⛔ 人工审批请求：${reason}`, { approvalId: ap.id, type });
    return ap;
  }

  // 人工审批入口
  approve(approvalId, decision, note = '') {
    const ap = this.approvals.find(a => a.id === approvalId);
    if (!ap) return { ok: false, error: '审批项不存在' };
    if (ap.status !== 'PENDING') return { ok: false, error: '审批项已处理' };
    ap.status = decision === 'approve' ? 'APPROVED' : 'REJECTED';
    ap.decisionAt = nowISO();
    ap.note = note;
    this.metrics.approvalsPending = this.approvals.filter(a => a.status === 'PENDING').length;
    this._log('human', `人工审批 ${ap.status}：${ap.reason}`, { approvalId, note });
    return { ok: true, approval: ap };
  }

  // ---------------- 主循环：跑一个周期 ----------------
  async runCycle() {
    this.metrics.cycles++;
    const c = this.metrics.cycles;
    this._log('system', `===== 第 ${c} 个周期开始 =====`);

    // 1) 调研员：发现机会（实时搜索 + 情报库，回退种子库）
    let discovered = null;
    if (this.opportunitySource) {
      try {
        discovered = await this.opportunitySource.discover({ cycle: c });
      } catch (e) {
        this._log('scout', '情报源调用失败，回退内置数据', { error: String(e.message || e) });
      }
    }
    const scoutOut = await this._think('scout', '搜索全网赚钱机会', { cycle: c, discovered });
    const found = scoutOut.opportunities?.length ? scoutOut.opportunities
      : (discovered?.opportunities?.length ? discovered.opportunities : OPPORTUNITY_SEEDS);
    if (discovered) {
      this.intelMeta = {
        source: discovered.source,
        live: discovered.live,
        describe: this.opportunitySource?.describe?.() || discovered.source,
        lastQuery: discovered.query,
        liveCount: discovered.liveCount || 0
      };
    }
    // 真实情报不篡改原始评分；仅种子库加轻微确定性扰动以模拟"新情报"
    this.opportunities = found.map(o => {
      const real = o.origin === 'intel' || o.origin === 'live_search';
      return {
        ...o,
        score: scoreOpportunity(o),
        discoveredAt: o.discoveredAt || nowISO(),
        demand: real ? o.demand : clamp(o.demand + Math.round((this._rand() - 0.5) * 2), 0, 10)
      };
    });
    this.metrics.ideasScanned += this.opportunities.length;
    this._log('scout', `扫描到 ${this.opportunities.length} 条机会线索（来源：${this.intelMeta.source}）`, {
      top: this.opportunities.slice().sort((a, b) => b.score - a.score)[0]?.title,
      source: this.intelMeta.source,
      live: this.intelMeta.live
    });

    // 2) CEO：评估排序并选一个（跳过已有项目的）
    const ranked = this.opportunities.slice().sort((a, b) => b.score - a.score);
    const existingTitles = new Set(this.projects.map(p => p.idea.title));
    const choice = ranked.find(o => !existingTitles.has(o.title));
    if (!choice) {
      this._log('ceo', '暂无新的可执行机会，进入迭代模式');
      await this._iterateExisting();
      return this._cycleSummary();
    }
    const available = ranked.filter(o => !existingTitles.has(o.title));
    const ceoOut = await this._think('ceo', '选择本周期执行的机会', { ranked: available, cycle: c });
    // CEO 只能从「尚未立项」的机会里选，杜绝重复立项
    const ceoChoice = ceoOut.choice && available.find(o => o.id === ceoOut.choice.id);
    const chosen = ceoChoice || available.find(o => o.id === choice?.id) || available[0];
    this._log('ceo', `选定机会：${chosen.title}（综合分 ${chosen.score}）`, {
      score: chosen.score, reason: chosen.signal
    });

    // 创建项目
    const project = {
      id: uid('proj'), idea: chosen, stage: 'discovered',
      createdAt: nowISO(), prd: null, finance: null, security: null,
      devPlan: null, opsPlan: null, iterations: [], approvedForBuild: false
    };
    this.projects.push(project);
    this.metrics.projectsCreated++;

    // 3) 产品经理：产出 PRD
    project.stage = 'prd';
    const productOut = await this._think('product', '撰写 PRD', { opportunity: chosen, cycle: c });
    project.prd = productOut.prd;
    this._log('product', `产出 PRD：${project.prd.features.length} 项功能，定价 ${project.prd.pricing.pro}`, {
      target: project.prd.target
    });

    // 4) 财务：测算
    project.stage = 'finance_review';
    const financeOut = await this._think('finance', '成本收益测算', { opportunity: chosen, prd: project.prd });
    project.finance = financeOut;
    this._log('finance', `财务结论 ${financeOut.verdict}：${financeOut.details.note}`, {
      breakEvenMonths: financeOut.details.breakEvenMonths
    });
    if (financeOut.verdict === 'NO-GO') {
      project.stage = 'rejected_by_finance';
      this._log('ceo', '项目被财务否决，终止');
      return this._cycleSummary();
    }

    // 5) 安全审核 + 6) 讨论/修订循环（Agent 间自动排查修复）
    project.stage = 'security_review';
    let revision = 0;
    let securityOut = await this._think('security', '安全与合规审查', {
      opportunity: chosen, prd: project.prd, revision
    });
    const debateRecord = {
      id: uid('debate'), projectId: project.id, rounds: [], result: null
    };
    this.discussions.push(debateRecord);

    while (revision < this.config.maxDebateRounds) {
      const round = { round: revision + 1, messages: [] };
      // 安全审核发言
      round.messages.push({
        from: 'security', verdict: securityOut.verdict,
        text: securityOut.issues.join('；')
      });
      this._log('security', `第 ${revision + 1} 轮审核：${securityOut.verdict} — ${securityOut.issues[0]}`, {
        issues: securityOut.issues
      });

      if (securityOut.verdict === 'PASS' || securityOut.verdict === 'BLOCK') {
        debateRecord.result = securityOut.verdict;
        break;
      }

      // 产品/开发回应并修订
      const fixOut = await this._think('product', '根据安全意见修订 PRD', {
        opportunity: chosen, prd: project.prd, revision: revision + 1, issues: securityOut.issues
      });
      project.prd = fixOut.prd;
      round.messages.push({
        from: 'product', verdict: 'REVISED',
        text: `已按意见修订：增加数据最小化、密钥不外置、发布前人工复核（第 ${revision + 1} 版）`
      });
      this._log('product', `根据安全意见修订 PRD（第 ${revision + 1} 版）`);
      debateRecord.rounds.push(round);

      revision++;
      securityOut = await this._think('security', '复审修订版', {
        opportunity: chosen, prd: project.prd, revision
      });
    }
    project.security = securityOut;
    if (securityOut.verdict === 'BLOCK') {
      project.stage = 'blocked_by_security';
      this._log('security', '安全审核一票否决，项目终止');
      return this._cycleSummary();
    }

    // 7) 开发：拆解任务
    project.stage = 'building';
    const devOut = await this._think('dev', '制定 MVP 实现计划', { opportunity: chosen, prd: project.prd });
    project.devPlan = devOut.plan;
    for (const t of devOut.plan.tasks) {
      this.tasks.push({
        id: uid('task'), projectId: project.id, title: t,
        assignedTo: 'dev', status: 'DONE', cycle: c, finishedAt: nowISO()
      });
      this.metrics.tasksDone++;
    }
    this._log('dev', `拆解并完成 ${devOut.plan.tasks.length} 项开发任务`, {
      stack: devOut.plan.stack, estimateHours: devOut.plan.estimateHours
    });

    // 8) 运营：获客计划
    project.stage = 'listing';
    const opsOut = await this._think('ops', '制定获客与增长计划', { opportunity: chosen, prd: project.prd });
    project.opsPlan = opsOut.plan;
    this._log('ops', `制定获客计划：${opsOut.plan.channels.length} 个渠道`, {
      experiment: opsOut.plan.experiment
    });

    // 9) 人工审批关卡：发布与资金 —— 引擎到此暂停
    if (chosen.startupCost >= this.config.approvalThresholdUSD) {
      this._requestApproval('spend', `启动资金 $${chosen.startupCost} 超过审批阈值 $${this.config.approvalThresholdUSD}`, {
        projectId: project.id, amount: chosen.startupCost
      });
    }
    this._requestApproval('publish', `对外发布「${chosen.title}」并注册分发渠道`, {
      projectId: project.id, channels: opsOut.plan.channels
    });
    project.stage = 'awaiting_human_approval';
    this._log('ceo', '项目完成构建，等待人工审批后才会对外发布');

    return this._cycleSummary();
  }

  // 迭代模式：对已获批项目做持续迭代
  async _iterateExisting() {
    const live = this.projects.filter(p => p.stage === 'iterating' || p.stage === 'awaiting_human_approval');
    if (live.length === 0) {
      this._log('ops', '暂无可迭代项目，等待下一轮机会扫描');
      return;
    }
    const p = live[0];
    const opsOut = await this._think('ops', '根据反馈迭代', { opportunity: p.idea, prd: p.prd });
    const it = {
      id: uid('iter'), at: nowISO(),
      version: p.iterations.length + 1,
      changes: ['优化首次使用引导', '补充 2 个真实用例', '根据搜索反馈微调定位'],
      note: opsOut.plan.experiment
    };
    p.iterations.push(it);
    p.stage = 'iterating';
    this._log('ops', `项目迭代 v${it.version}：${it.changes.join('、')}`, { projectId: p.id });
  }

  _cycleSummary() {
    return {
      cycle: this.metrics.cycles,
      metrics: { ...this.metrics },
      projects: this.projects.map(p => ({ id: p.id, title: p.idea.title, stage: p.stage, score: p.idea.score })),
      pendingApprovals: this.approvals.filter(a => a.status === 'PENDING').map(a => ({ id: a.id, type: a.type, reason: a.reason }))
    };
  }

  // 完整状态导出（审计 / 可视化）
  getState() {
    return {
      config: this.config,
      intelMeta: this.intelMeta,
      metrics: { ...this.metrics },
      opportunities: this.opportunities,
      projects: this.projects,
      tasks: this.tasks,
      discussions: this.discussions,
      approvals: this.approvals,
      events: this.events,
      generatedAt: nowISO()
    };
  }
}

// 便捷函数：跑 N 个周期
export async function runCycles(company, n = 1) {
  const results = [];
  for (let i = 0; i < n; i++) results.push(await company.runCycle());
  return results;
}

export default Company;
