import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { resolveChatId } from "../context.js";
import { messageResult, okResult, safe } from "../format.js";
import { chatIdSchema, mediaInputSchema, parseModeSchema, sendOptionsShape, toParseMode, toReplyMarkup } from "../schemas.js";
import { resolveMedia, type ApiParams, type UploadFile } from "../telegram.js";

const messageIdSchema = z.number().int().positive().describe("Target message id");

const EditMessageInput = z
  .object({
    message_id: messageIdSchema,
    chat_id: chatIdSchema,
    text: z.string().min(1).max(4096).optional().describe("New text for a text post (max 4096)"),
    caption: z.string().max(1024).optional().describe("New caption for a media post (max 1024). Empty string removes caption"),
    parse_mode: parseModeSchema,
    disable_link_preview: z.boolean().optional(),
    show_caption_above_media: z.boolean().optional(),
    media: mediaInputSchema.optional().describe("Replace the media of a media post: URL, local path or file_id (same format as in send_* tools)"),
    media_type: z
      .enum(["photo", "video", "animation", "document", "audio"])
      .optional()
      .describe("Type of the new media. Default: inferred from file extension (jpg/png/webp→photo, mp4/mov→video, gif→animation, mp3/m4a/ogg→audio, else document)"),
    has_spoiler: z.boolean().optional().describe("Blur the new media (photo/video/animation)"),
    buttons: sendOptionsShape.buttons,
    clear_buttons: z.boolean().optional().describe("Remove the inline keyboard"),
  })
  .strict();

function inferMediaType(media: string): "photo" | "video" | "animation" | "document" | "audio" {
  const ext = media.split(/[?#]/)[0]!.split(".").pop()?.toLowerCase() ?? "";
  if (["jpg", "jpeg", "png", "webp"].includes(ext)) return "photo";
  if (["mp4", "mov", "webm", "mkv"].includes(ext)) return "video";
  if (ext === "gif") return "animation";
  if (["mp3", "m4a", "ogg", "oga", "wav", "flac"].includes(ext)) return "audio";
  return "document";
}

const DeleteMessagesInput = z
  .object({
    message_ids: z.array(messageIdSchema).min(1).max(100).describe("1–100 message ids to delete"),
    chat_id: chatIdSchema,
  })
  .strict();

const PinInput = z
  .object({
    message_id: messageIdSchema,
    chat_id: chatIdSchema,
    disable_notification: z.boolean().optional().describe("Pin silently"),
  })
  .strict();

const UnpinInput = z
  .object({
    message_id: messageIdSchema.optional().describe("Message to unpin; omit to unpin the most recent pinned message"),
    chat_id: chatIdSchema,
  })
  .strict();

const CopyForwardInput = z
  .object({
    from_chat_id: z.union([z.string(), z.number()]).describe("Source chat id or @username"),
    message_id: messageIdSchema.describe("Message id in the source chat"),
    chat_id: chatIdSchema,
    mode: z.enum(["copy", "forward"]).default("copy").describe("'copy' re-posts without 'Forwarded from' header; 'forward' keeps it"),
    caption: z.string().max(1024).optional().describe("Override caption (copy mode only)"),
    parse_mode: parseModeSchema,
    buttons: sendOptionsShape.buttons,
    disable_notification: sendOptionsShape.disable_notification,
    protect_content: sendOptionsShape.protect_content,
  })
  .strict();

const ReactionInput = z
  .object({
    message_id: messageIdSchema,
    chat_id: chatIdSchema,
    emoji: z.string().optional().describe("Reaction emoji (e.g. 👍 🔥 ❤️); omit to remove the reaction"),
    is_big: z.boolean().optional().describe("Big animation"),
  })
  .strict();

export function registerManageTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "telegram_edit_message",
    {
      title: "Edit post",
      description: `Edit a post previously sent by this bot: text, caption, media and/or inline buttons (Bot API editMessageText / editMessageCaption / editMessageMedia / editMessageReplyMarkup — chosen automatically).

Rules: 'text' only for text posts; 'caption' / 'media' (+ optional media_type, has_spoiler) only for media posts; 'buttons' for any; 'clear_buttons' removes the keyboard. Polls, albums' individual items and video notes have limited editability.

Returns the updated message summary.`,
      inputSchema: EditMessageInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      if (p.text === undefined && p.caption === undefined && !p.media && !p.buttons && !p.clear_buttons)
        throw new Error("Provide at least one of: text, caption, media, buttons, clear_buttons");
      if (p.text !== undefined && (p.caption !== undefined || p.media))
        throw new Error("'text' is for text posts; 'caption'/'media' are for media posts — do not mix them in one call");
      const base: ApiParams = { chat_id: resolveChatId(ctx, p.chat_id), message_id: p.message_id };
      const reply_markup = p.clear_buttons ? { inline_keyboard: [] } : toReplyMarkup(p.buttons);
      let result: unknown;

      if (p.media) {
        const files: Record<string, UploadFile> = {};
        const mediaType = p.media_type ?? inferMediaType(p.media);
        const r = await resolveMedia(p.media);
        let ref: string;
        if (r.kind === "ref") ref = r.value;
        else {
          files.newmedia = r.file;
          ref = "attach://newmedia";
        }
        result = await ctx.client.call(
          "editMessageMedia",
          {
            ...base,
            media: {
              type: mediaType,
              media: ref,
              ...(p.caption !== undefined ? { caption: p.caption, parse_mode: toParseMode(p.parse_mode) } : {}),
              ...(p.has_spoiler && mediaType !== "document" && mediaType !== "audio" ? { has_spoiler: true } : {}),
              ...(p.show_caption_above_media !== undefined ? { show_caption_above_media: p.show_caption_above_media } : {}),
            },
            reply_markup,
          },
          files,
        );
      } else if (p.text !== undefined) {
        result = await ctx.client.call("editMessageText", {
          ...base,
          text: p.text,
          parse_mode: toParseMode(p.parse_mode),
          link_preview_options: p.disable_link_preview ? { is_disabled: true } : undefined,
          reply_markup,
        });
      } else if (p.caption !== undefined) {
        result = await ctx.client.call("editMessageCaption", {
          ...base,
          caption: p.caption,
          parse_mode: toParseMode(p.parse_mode),
          show_caption_above_media: p.show_caption_above_media,
          reply_markup,
        });
      } else {
        result = await ctx.client.call("editMessageReplyMarkup", { ...base, reply_markup });
      }
      return messageResult(result, "Edited");
    }),
  );

  server.registerTool(
    "telegram_delete_messages",
    {
      title: "Delete posts",
      description: `Delete 1–100 posts from the channel by message_id (Bot API deleteMessages). Irreversible. The bot needs 'Delete messages' admin right.

Returns: { deleted: true, message_ids }.`,
      inputSchema: DeleteMessagesInput,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      await ctx.client.call("deleteMessages", { chat_id: resolveChatId(ctx, p.chat_id), message_ids: p.message_ids });
      return okResult(`Deleted ${p.message_ids.length} message(s): ${p.message_ids.join(", ")}`, { deleted: true, message_ids: p.message_ids });
    }),
  );

  server.registerTool(
    "telegram_pin_message",
    {
      title: "Pin post",
      description: "Pin a post at the top of the channel (Bot API pinChatMessage). Needs 'Pin messages' admin right.",
      inputSchema: PinInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      await ctx.client.call("pinChatMessage", { chat_id: resolveChatId(ctx, p.chat_id), message_id: p.message_id, disable_notification: p.disable_notification });
      return okResult(`Pinned message ${p.message_id}`, { pinned: true, message_id: p.message_id });
    }),
  );

  server.registerTool(
    "telegram_unpin_message",
    {
      title: "Unpin post",
      description: "Unpin a specific post, or the most recent pinned post if message_id is omitted (Bot API unpinChatMessage).",
      inputSchema: UnpinInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      await ctx.client.call("unpinChatMessage", { chat_id: resolveChatId(ctx, p.chat_id), message_id: p.message_id });
      return okResult(`Unpinned ${p.message_id ?? "latest pinned message"}`, { unpinned: true, message_id: p.message_id ?? null });
    }),
  );

  server.registerTool(
    "telegram_copy_message",
    {
      title: "Copy or forward a post",
      description: `Re-publish a message from another chat/channel into the target channel (Bot API copyMessage / forwardMessage).

mode='copy' (default) creates a fresh post without the 'Forwarded from' header and lets you override caption and buttons. mode='forward' keeps attribution. The bot must be able to read the source chat (member/admin or public channel).

Returns the new message summary (for forward) or { message_id } (for copy).`,
      inputSchema: CopyForwardInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    safe(async (p) => {
      const chat_id = resolveChatId(ctx, p.chat_id);
      if (p.mode === "forward") {
        const msg = await ctx.client.call("forwardMessage", {
          chat_id, from_chat_id: p.from_chat_id, message_id: p.message_id,
          disable_notification: p.disable_notification, protect_content: p.protect_content,
        });
        return messageResult(msg, "Forwarded");
      }
      const res = await ctx.client.call<{ message_id: number }>("copyMessage", {
        chat_id, from_chat_id: p.from_chat_id, message_id: p.message_id,
        caption: p.caption, parse_mode: p.caption !== undefined ? toParseMode(p.parse_mode) : undefined,
        reply_markup: toReplyMarkup(p.buttons),
        disable_notification: p.disable_notification, protect_content: p.protect_content,
      });
      return okResult(`Copied as message_id=${res.message_id}`, { message_id: res.message_id, chat_id });
    }),
  );

  server.registerTool(
    "telegram_set_reaction",
    {
      title: "Set reaction on a post",
      description: "Set (or remove, if emoji omitted) the channel's reaction on a post (Bot API setMessageReaction). Only emoji allowed in the channel's reaction settings work.",
      inputSchema: ReactionInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      const chat_id = resolveChatId(ctx, p.chat_id);
      if (p.emoji) {
        const chat = await ctx.client.call<{ available_reactions?: Array<{ type: string; emoji?: string }> }>("getChat", { chat_id });
        const allowed = chat.available_reactions;
        if (allowed && allowed.length === 0)
          throw new Error("Reactions are disabled in this chat (available_reactions is empty). Enable them in channel settings → Reactions.");
        if (allowed && !allowed.some((r) => r.type === "emoji" && r.emoji === p.emoji))
          throw new Error(`Reaction ${p.emoji} is not allowed here. Allowed: ${allowed.map((r) => r.emoji ?? r.type).join(" ")}`);
      }
      await ctx.client.call("setMessageReaction", {
        chat_id,
        message_id: p.message_id,
        reaction: p.emoji ? [{ type: "emoji", emoji: p.emoji }] : [],
        is_big: p.is_big,
      });
      return okResult(p.emoji ? `Reacted ${p.emoji} to message ${p.message_id}` : `Removed reaction from message ${p.message_id}`, {
        message_id: p.message_id, emoji: p.emoji ?? null,
      });
    }),
  );
}
