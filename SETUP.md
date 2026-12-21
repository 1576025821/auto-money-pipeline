# 配置指南：从零到全自动运行

## 第 1 步：决定 LLM 后端（决定是否"真实思考"）

不配也能跑（降级到本地规则引擎 + 情报库）。要真实推理，在 GitHub 仓库 `Settings → Secrets and variables → Actions` 加：

| Secret | 说明 | 推荐 |
|---|---|---|
| `DEEPSEEK_API_KEY` | DeepSeek，国内便宜，推荐起步 | ✅ 最省钱 |
| `OPENAI_API_KEY` | OpenAI | 可选 |
| `ANTHROPIC_API_KEY` | Claude | 可选 |
| `LLM_BACKEND` | `auto` / `deepseek` / `openai` / `anthropic` / `none` | `auto` |

## 第 2 步：搜索后端（决定是否"实时联网"）

| Secret | 说明 |
|---|---|
| `TAVILY_API_KEY` | Tavily，专为 LLM 设计的搜索，推荐 |
| `SERPER_API_KEY` | Serper（Google 结果） |
| `SEARCH_BACKEND` | `auto` / `tavily` / `serper` / `ddg` / `none` |
| `ENABLE_DDG_SEARCH` | `1` 开启免费 DuckDuckGo（可能被限流） |

## 第 3 步：自动部署（可选，决定是否"自动上线"）

| Secret | 说明 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token，需 `Pages:Edit` 权限 |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare 账户 ID |
| `CF_PROJECT_PREFIX` | Pages 项目名前缀，默认 `automoney` |

拿到 token 后 workflow 会自动把 `sites/` 下每个站部署到 Cloudflare Pages，返回 `*.pages.dev` 地址。不配就只产出站点文件，不部署。

## 第 4 步：收款账户（必须你本人，无法自动化）

这是唯一无法代劳的环节。选一个：

| 平台 | 门槛 | 费率 | 结算 | 适合 |
|---|---|---|---|---|
| **Lemon Squeezy** | 个人身份证/护照 | 5% + $0.50 | 净额 30 天 | 出海，MoR 代缴全球税 |
| **Creem** | 个人即可 | 约 5% + 固定费 | 每周 | 出海，对独立开发者友好 |
| **面包多** | 仅需身份证 | 3%~5% | T+3~T+7 | 国内，工具软件/卡密 |
| **爱发电** | 仅需身份证 | 6% | T+15 | 国内，创作者赞助 |

⚠️ **绝对不要**用任何"免签挂机宝 / 短信监听 / 假支付网关"——会导致微信/支付宝被永久风控，甚至承担法律责任。

创建产品后，把链接填进对应 `sites/NN-xxx/payment.json` 的 `checkoutUrl` 字段。

## 第 5 步：Webhook 验签（收到钱后自动开通权益）

收款平台支持 Webhook，务必实现三条铁律：

1. **HMAC-SHA256 签名校验**——确认回调来自平台
2. **transaction_id 幂等**——防止重复发货
3. **实付金额校验**——防止 0.01 元解锁万元会员

生产级 TypeScript 模板见安装技能里的 `~/.workbuddy/skills/indie-developer-payment-compliance-advisor/templates/payment-webhook-verify.ts`。

## 第 6 步：人工审批后发布

每次运行产出 `out/manifest.json`，列出所有项目和审批关卡。你确认内容属实、价格合理后，再手动批准部署 + 挂上收款链接。

## 定时规则

workflow 默认每天 UTC 00:30（北京时间 08:30）运行。改 `.github/workflows/daily-pipeline.yml` 里的 `cron` 即可调整。GitHub 公开仓库的 Actions 免费。

## 成本

- GitHub Actions：公开仓库免费
- Cloudflare Pages：免费额度 generous
- LLM：DeepSeek 每次运行约几分钱；不配 key 则零成本
- 收款：按交易抽成，无月费

**注意**：Vercel Hobby 版禁止商用，若要收费请用 Cloudflare Pages 或升 Vercel 付费档。
