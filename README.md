# AutoMoney Pipeline

一套**全自动流水线**：定时发现机会 → 多 Agent 立项 → 自动生成落地页 → 自动生成收款配置 → 自动部署 → 收款自动发卡密。**资金、签约、发布、数据四类动作永远停在人工审批关卡**——这是刻意设计、不可关闭的安全边界。

> 🆕 **本地全自动已就绪**：不依赖 GitHub Actions，零依赖在本机跑完整流程。
> 立刻上手见 **[LOCAL_START.md](./LOCAL_START.md)**（30 秒跑通）；收款账户怎么开见 **[收款账号开通指南.md](./收款账号开通指南.md)**。
> ```bash
> node local/check-config.mjs      # 配置自检
> node local/daemon.mjs --once     # 立即跑一次
> node local/dashboard.mjs         # 控制台 http://localhost:8787
> ```

## 它能自动做什么

| 环节 | 自动化程度 | 说明 |
|---|---|---|
| 发现机会 | ✅ 全自动 | 每天定时扫描全网 + 15 条带来源的真实情报 |
| 立项决策 | ✅ 全自动 | 7 个 Agent 角色讨论、评分、修订、产出 PRD |
| 生成落地页 | ✅ 全自动 | 每个立项项目生成一个可部署的静态站 |
| 生成收款配置 | ✅ 全自动 | 输出含真实费率对比的 `payment.json` 模板 |
| 部署上线 | ⚙️ 半自动 | 配了 Cloudflare token 就自动部署，否则只产出不部署 |
| 收款 / 实名 / 税务 | ❌ 必须你本人 | 任何工具都无法替你拥有账户 |
| 花钱 / 签约 / 发布 | ❌ 人工审批 | 生成审批请求，等你批准 |

## 目录结构

```
auto-money-pipeline/
├── .github/workflows/daily-pipeline.yml   # 定时调度（每天 UTC 00:30）
├── pipeline.mjs                            # 流水线调度器（大脑）
├── engine/                                 # 复用的虚拟公司引擎
│   ├── engine.mjs                          #   7 角色 + 讨论 + 审批状态机
│   ├── providers.mjs                       #   LLM/搜索多后端 + 无 key 降级
│   └── intel.json                          #   15 条真实情报（带来源/日期）
├── sites/                                  # 自动生成的落地页（每次运行产出）
│   └── NN-xxx/index.html                   #   单文件静态站
│   └── NN-xxx/payment.json                 #   收款配置模板
├── out/
│   ├── manifest.json                       # 部署清单 + 审批关卡
│   └── state.json                          # 完整状态快照
├── local/                                  # 🆕 本地全自动套件（零依赖）
│   ├── check-config.mjs                    #   配置自检
│   ├── daemon.mjs                          #   定时守护进程（替代 GitHub Actions）
│   ├── deploy.mjs                          #   自动部署（Cloudflare / 本地）
│   ├── dashboard.mjs                       #   可视化控制台
│   ├── webhook-server.mjs                  #   收款验签 + 发卡密
│   └── lib/                                #   env / verify / license 三个零依赖库
├── .env.example                            # 环境变量模板
├── LOCAL_START.md                          # 🆕 本地启动说明
├── 收款账号开通指南.md                      # 🆕 四个平台开通步骤
└── SETUP.md                                # GitHub Actions 配置指南
```

## 本地运行

```bash
node pipeline.mjs 1
```

无 key 也能跑——自动降级到情报库 + 本地规则引擎，验证整条链路。有 key 则走真实 LLM 推理（见 SETUP.md）。

## 触发全自动

推送到 GitHub 后，workflow 每天自动跑一次。也可在 Actions 页面手动点 "Run workflow" 立即触发。

## 从"产出"到"收到钱"还差什么

流水线把能自动化的都做了，但下面三步**必须你本人做**，这不是技术限制，是账户和法律事实：

1. **开一个收款账户**：推荐 Lemon Squeezy / Creem（出海，MoR 代缴税）或面包多 / 爱发电（国内，代征）。费率见 `sites/*/payment.json`。
2. **填收款链接**：把平台给你的产品链接填进 `payment.json` 的 `checkoutUrl`，并配好 Webhook 验签（HMAC-SHA256 + 幂等 + 金额校验）。
3. **人工审批后发布**：确认落地页内容属实、价格合理，再批准部署。

## 诚实的边界

- **做出来 ≠ 有人买**。自动化解决的是"发现+生产+部署"，真正的瓶颈是流量、定价、复购——这些靠运营，Agent 帮不了太多。
- **情报评分是启发式推断**，不是市场统计；来源和日期是真的，评分仅供排序参考。
- **落地页是模板**，发布前你必须核实主张属实、避免夸大宣传。
- 任何宣称"给一笔钱就全自动躺赚"的项目都是骗局或赌博。这套系统的价值是把能自动化的做扎实、把该你决策的标清楚。

## 安全设计

- 不执行任何支付、转账、签约、对外发布动作
- 所有 API key 只走 GitHub Secrets / 环境变量，不写死、不进产物
- 收款配置明确标注 `CONFIG_REQUIRED_HUMAN_ACTION`，不含任何真实账户密钥
- 收款渠道明确警告远离"免签挂机/短信监听"黑灰产
