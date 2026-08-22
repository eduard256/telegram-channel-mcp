#!/usr/bin/env node
/**
 * telegram-channel-mcp-server - MCP server for publishing and managing posts in a Telegram channel.
 * Transport: stdio. Config: TELEGRAM_BOT_TOKEN (required), TELEGRAM_CHAT_ID (default channel).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createContext } from "./context.js";
import { registerChatTools } from "./tools/chat.js";
import { registerManageTools } from "./tools/manage.js";
import { registerMediaTools } from "./tools/media.js";
import { registerMessageTools } from "./tools/messages.js";
import { registerPollTools } from "./tools/polls.js";

export function buildServer(): McpServer {
  const ctx = createContext();
  const server = new McpServer({ name: "telegram-channel-mcp-server", version: "1.0.0" });
  registerMessageTools(server, ctx);
  registerMediaTools(server, ctx);
  registerPollTools(server, ctx);
  registerManageTools(server, ctx);
  registerChatTools(server, ctx);
  return server;
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(`telegram-channel-mcp-server — MCP server (stdio) for posting to a Telegram channel.

Env:
  TELEGRAM_BOT_TOKEN  bot token from @BotFather (required)
  TELEGRAM_CHAT_ID    default channel id (-100…) or @username (optional)

Tools: telegram_send_message, telegram_send_photo, telegram_send_video, telegram_send_animation,
       telegram_send_document, telegram_send_audio, telegram_send_voice, telegram_send_video_note,
       telegram_send_media_group, telegram_send_paid_media, telegram_send_poll, telegram_stop_poll,
       telegram_edit_message, telegram_delete_messages, telegram_pin_message, telegram_unpin_message,
       telegram_copy_message, telegram_set_reaction, telegram_get_chat`);
    return;
  }
  const server = buildServer();
  await server.connect(new StdioServerTransport());
  console.error("telegram-channel-mcp-server running on stdio");
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
