import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { resolveChatId } from "../context.js";
import { messageResult, safe } from "../format.js";
import { parseModeSchema, sendOptionsShape, toParseMode, toReplyMarkup } from "../schemas.js";

const SendMessageInput = z
  .object({
    text: z.string().min(1).max(4096).describe("Post text (max 4096 chars)"),
    parse_mode: parseModeSchema,
    disable_link_preview: z.boolean().optional().describe("Disable link preview"),
    link_preview_url: z.string().url().optional().describe("URL to use for the preview (must be present in text)"),
    link_preview_large: z.boolean().optional().describe("Prefer a large preview image"),
    link_preview_above_text: z.boolean().optional().describe("Show the preview above the text"),
    ...sendOptionsShape,
  })
  .strict();

export function registerMessageTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "telegram_send_message",
    {
      title: "Send text post",
      description: `Publish a text post to a Telegram channel (Bot API sendMessage).

Supports HTML formatting by default (bold, italic, underline, strikethrough, spoiler, code, code blocks, quotes, expandable quotes, links), link-preview control, inline buttons (URL / callback / copy-text, optional color style), silent delivery and forward protection.

Args: text, parse_mode ('HTML' | 'MarkdownV2' | 'none'), disable_link_preview, link_preview_url, link_preview_large, link_preview_above_text, chat_id, buttons, reply_to_message_id, disable_notification, protect_content.

Returns: { message_id, chat_id, chat_title, date, kind:'text', text, link }.

Use telegram_send_photo / telegram_send_video etc. for posts with media.`,
      inputSchema: SendMessageInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    safe(async (p) => {
      const link_preview_options =
        p.disable_link_preview || p.link_preview_url || p.link_preview_large !== undefined || p.link_preview_above_text !== undefined
          ? {
              is_disabled: p.disable_link_preview,
              url: p.link_preview_url,
              prefer_large_media: p.link_preview_large,
              show_above_text: p.link_preview_above_text,
            }
          : undefined;
      const msg = await ctx.client.call("sendMessage", {
        chat_id: resolveChatId(ctx, p.chat_id),
        text: p.text,
        parse_mode: toParseMode(p.parse_mode),
        link_preview_options,
        reply_markup: toReplyMarkup(p.buttons),
        reply_to_message_id: p.reply_to_message_id,
        disable_notification: p.disable_notification,
        protect_content: p.protect_content,
      });
      return messageResult(msg);
    }),
  );
}
