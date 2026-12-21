# 本地全自动流水线 · 启动说明

> 目标：在本机把「发现机会 → Agent 立项 → 生成落地页 → 部署 → 收款发卡密」全自动跑起来。
> 零依赖（只用 Node 18+ 内置模块），`npm install` 都不需要。

---

## 30 秒上手（现在就能跑）

```bash
cd auto-money-pipeline

# 1. 看配置状态（告诉你缺什么）
node local/check-config.mjs

# 2. 立即跑一次流水线（生成落地页 + 收款配置）
node local/daemon.mjs --once

# 3. 打开控制台看结果
node local/dashboard.mjs
# 浏览器打开 http://localhost:8787
```

这就跑通了**本地全自动的核心**：无需 GitHub Actions、无需任何 API key。

---

## 完整启动（三个终端）

**终端 1 — 定时守护进程**（替代 GitHub Actions）
```bash
node local/daemon.mjs              # 每天 08:30 自动跑（可改 .env 的 RUN_HOUR/RUN_MINUTE）
node local/daemon.mjs --interval 5 # 或每 5 分钟跑一次（测试用）
```

**终端 2 — 控制台**
```bash
node local/dashboard.mjs           # http://localhost:8787
```

**终端 3 — 收款验签服务**（拿到收款 secret 后）
```bash
node local/webhook-server.mjs      # http://localhost:9876
node local/webhook-server.mjs --selftest  # 先验签自测（10 项）
```

可选：**部署脚本**
```bash
node local/deploy.mjs --local      # 本地预览地址
node local/deploy.mjs --serve      # 常驻本地静态服务器
node local/deploy.mjs --cloud      # 部署到 Cloudflare Pages（需 token）
```

---

## 架构：谁在自动，谁在人工

```
本地守护进程 (daemon.mjs)
   │ 每天定时 / 每 N 分钟
   ▼
pipeline.mjs ── 机会发现 (intel.json 15 条真实情报 / 实时搜索)
   │            7 个 Agent 立项评审 (engine.mjs)
   │            生成落地页 (sites/NN-xxx/index.html)
   │            生成收款配置 (payment.json)
   ▼
out/manifest.json  ← 部署清单 + 审批关卡
   │
   ├──▶ deploy.mjs ──▶ Cloudflare Pages (*.pages.dev) 或本地预览
   │
   └──▶ dashboard.mjs ── 你看状态、点「立即运行」、人工审批

收款路径（独立）：
   平台 Webhook ──▶ webhook-server.mjs
                      1. HMAC-SHA256 验签
                      2. transaction_id 幂等
                      3. 实付金额校验
                      4. 发卡密 → out/license-keys.json
```

### 能全自动的（绿区）
- 定时发现机会、7 Agent 讨论立项、生成落地页、生成收款配置
- 有 Cloudflare token 时自动部署上线
- 收到付款回调后自动验签、发卡密

### 必须你本人做的（琥珀区，无法自动化）
- **LLM API key**：让 Agent 真实思考（不配也能跑，用本地规则引擎）
- **收款账户实名**：见 `收款账号开通指南.md`
- **填收款链接**：把付款链接写进 `payment.json` 的 `checkoutUrl`
- **人工审批发布**：默认不自动发布；控制台点「批准」才记录放行
- **所得税申报**：MoR 平台不代缴你的本地所得税

---

## 能力配置的三种档位

| 档位 | 配置 | 效果 |
|---|---|---|
| **零成本档**（默认） | 全部留空 | 情报缓存发现机会 + 本地规则引擎立项 + 本地预览站点 |
| **真实推理档** | 填 `DEEPSEEK_API_KEY` 或 `OPENAI_API_KEY` | Agent 用真 LLM 思考，成本几分钱/次 |
| **全自动生产档** | 再填 `CLOUDFLARE_API_TOKEN` + `PAYMENT_WEBHOOK_SECRET` | 定时发现→生成→自动部署→收款自动发卡密 |

配置方法：复制 `.env.example` 为 `.env`，按 `收款账号开通指南.md` 填。

---

## 安全边界（刻意不可关闭）

- 流水线**只生成产物**，不做任何真实支付、签约、发布、数据动作
- 所有对外动作生成审批请求，等人工批准（`AUTO_APPROVE=1` 可放开，不推荐）
- Webhook 三板斧全部通过才发卡密，任何一步失败都记录并拒绝
- `.env` 已在 `.gitignore`，密钥不会进 git 或状态导出

---

## 常见问题

**Q：没有 API key 能跑吗？**
能。默认走情报缓存 + 本地规则引擎，完全零成本。只是 Agent 不会"真实思考"。

**Q：和 GitHub Actions 那套冲突吗？**
不冲突，二选一或都跑。本地版适合即时控制，GitHub 版适合云端常驻。

**Q：生成的站点能直接收钱吗？**
不能。落地页里的收款区是占位说明，必须你填 `checkoutUrl` 才有效。

**Q：卡密存在哪？**
`out/license-keys.json`（已在 .gitignore）。生产环境建议换成 SQLite/Postgres，并加行级锁防并发双花。

**Q：Webhook 本地调试怎么让平台回调进来？**
用 ngrok 或 `creem listen`（Creem 专用）把 `http://localhost:9876` 暴露成公网 HTTPS。

---

## 文件清单

| 文件 | 作用 |
|---|---|
| `local/check-config.mjs` | 配置自检 |
| `local/daemon.mjs` | 定时守护进程 |
| `local/deploy.mjs` | 部署脚本（云/本地） |
| `local/dashboard.mjs` | 可视化控制台 |
| `local/webhook-server.mjs` | 收款验签 + 发卡密服务 |
| `local/lib/env.mjs` | .env 加载器（零依赖） |
| `local/lib/verify.mjs` | 验签三板斧 |
| `local/lib/license.mjs` | 卡密生成/核销 |
| `.env.example` | 环境变量模板 |
| `收款账号开通指南.md` | 四个平台的开通步骤 |
| `pipeline.mjs` | 主流水线（已有） |
| `engine/` | 虚拟公司引擎（已有） |

**验证命令**（一条跑完所有自测）：
```bash
node local/check-config.mjs >/dev/null && \
node local/webhook-server.mjs --selftest && \
node local/daemon.mjs --once >/dev/null && echo "全部自测通过"
```
