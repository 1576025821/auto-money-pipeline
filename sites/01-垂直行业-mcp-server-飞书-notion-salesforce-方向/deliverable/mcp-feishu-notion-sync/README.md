# mcp-feishu-notion-sync

飞书 × Notion 双向同步 MCP Server —— 让 Claude / Codex / 任意 MCP 客户端直接读写飞书文档、多维表格与 Notion 数据库。

## 这是什么

一个可直接运行的 MCP Server（stdio 协议），把国内用得最多的协作套件（飞书）和海外用得最多的知识库（Notion）打通：

- Agent 读飞书文档做总结、写回飞书纪要
- 飞书多维表格 ↔ Notion 数据库 自动同步（CRM / 工单 / 客户库）
- 全程走 MCP 工具调用，不是给 Agent 灌 prompt

## 包含的 11 个 MCP 工具

| 工具 | 作用 |
|------|------|
| `feishu_read_doc` | 读取飞书文档正文（纯文本） |
| `feishu_append_doc` | 向飞书文档追加内容 |
| `feishu_search_docs` | 按关键词搜索飞书云文档 |
| `feishu_list_bitable_records` | 读取飞书多维表格记录 |
| `feishu_create_bitable_record` | 新增多维表格记录 |
| `notion_query_database` | 查询 Notion 数据库 |
| `notion_create_page` | 在 Notion 数据库新建页面 |
| `notion_update_page` | 更新 Notion 页面属性 |
| `notion_read_page` | 读取 Notion 页面正文 |
| `sync_feishu_to_notion` | 执行多维表格 → Notion 同步 |
| `sync_status` | 诊断配置与凭证可用性 |

## 快速开始

**零依赖**：不需要 `npm install`，解压即用（要求 Node.js >= 18）。

```bash
cp .env.example .env   # 填入飞书 AppID/Secret 与 Notion Token
node src/cli.js doctor  # 验证配置与连通性
node test/handshake.test.js  # MCP 协议自测（11 项断言，无需凭证）
```

接入 MCP 客户端（以 Claude Desktop 为例，编辑 `claude_desktop_config.json`）：

```json
{
  "mcpServers": {
    "feishu-notion-sync": {
      "command": "node",
      "args": ["/绝对路径/mcp-feishu-notion-sync/src/index.js"],
      "env": {
        "FEISHU_APP_ID": "cli_xxx",
        "FEISHU_APP_SECRET": "xxx",
        "NOTION_TOKEN": "ntn_xxx"
      }
    }
  }
}
```

命令行执行一次同步：

```bash
node src/cli.js sync \
  --app <飞书多维表格 appToken> \
  --table <tableId> \
  --db <Notion databaseId> \
  --map "客户名称=Name,状态=Status,负责人=Owner"
```

## 冲突处理

同一字段两侧都改过时，按 `CONFLICT_STRATEGY` 决定：

- `newer_wins`（默认）：比较 `last_modified_time` 与 `last_edited_time`，新的一方覆盖
- `feishu_wins` / `notion_wins`：固定一侧优先

无论哪种策略，冲突记录都会返回在 `conflicts` 字段里，不会静默丢数据。

## 目录结构

```
mcp-feishu-notion-sync/
├─ src/
│  ├─ index.js       # MCP 协议层（JSON-RPC over stdio）
│  ├─ core.js        # 业务能力层：飞书/Notion 调用 + 同步逻辑（MCP 与 CLI 共用）
│  └─ cli.js         # 命令行：doctor / sync / sync-config
├─ test/
│  └─ handshake.test.js  # MCP 协议端到端自测
├─ docs/
│  ├─ 配置说明.md
│  └─ 飞书应用权限清单.md
├─ Dockerfile
├─ docker-compose.yml
├─ .env.example
├─ package.json
└─ README.md
```

## 授权与安全

- 凭证只从环境变量读取，不写入代码；`.env` 已在 `.gitignore` 中
- 飞书应用只申请最小必要权限（见 `docs/飞书应用权限清单.md`）
- Notion 集成只授权到需要同步的具体数据库
- 生产环境建议用 Docker 运行并挂载 `.env`

## 许可

个人 / 团队内部使用许可。不可转售、可二次分发源码。
