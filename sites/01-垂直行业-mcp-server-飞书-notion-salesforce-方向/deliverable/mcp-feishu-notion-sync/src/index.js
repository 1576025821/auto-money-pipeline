#!/usr/bin/env node
/**
 * 飞书 × Notion 双向同步 MCP Server —— 协议层（零依赖）
 * ---------------------------------------------------------------
 * 只用 Node.js 内置能力（readline / fs），不需要 npm install，解压即用。
 * 手写 JSON-RPC over stdio，兼容 MCP 规范（protocol 2024-11-05）。
 * 业务能力全部在 ./core.js，与 CLI 共用同一份实现。
 *
 * 运行环境：Node.js >= 18
 */

import readline from 'node:readline';
import { TOOLS, callTool, fail } from './core.js';

const PROTOCOL_VERSION = '2024-11-05';

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handle(msg) {
  const { id, method, params = {} } = msg;

  switch (method) {
    case 'initialize':
      reply(id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'mcp-feishu-notion-sync', version: '1.0.0' },
      });
      return;

    case 'notifications/initialized':
    case 'initialized':
      return;

    case 'ping':
      reply(id, {});
      return;

    case 'tools/list':
      reply(id, { tools: TOOLS });
      return;

    case 'tools/call': {
      const { name: toolName, arguments: toolArgs = {} } = params;
      try {
        reply(id, await callTool(toolName, toolArgs));
      } catch (err) {
        reply(id, fail(`执行 ${toolName} 失败：${err.message}`));
      }
      return;
    }

    default:
      if (id !== undefined) replyError(id, -32601, `Method not found: ${method}`);
  }
}

function main() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  rl.on('line', async (line) => {
    const text = line.trim();
    if (!text) return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      return;
    }
    try {
      await handle(msg);
    } catch (err) {
      if (msg.id !== undefined) replyError(msg.id, -32603, err.message);
    }
  });
  rl.on('close', () => process.exit(0));
  process.stderr.write('[mcp-feishu-notion-sync] 已启动（stdio，零依赖）\n');
}

main();
