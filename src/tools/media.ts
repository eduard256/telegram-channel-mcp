import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { resolveChatId } from "../context.js";
import { messageResult, messagesResult, safe } from "../format.js";
import {
  captionShape,
  chatIdSchema,
  mediaInputSchema,
  parseModeSchema,
  sendOptionsShape,
  spoilerShape,
  toParseMode,
  toReplyMarkup,
} from "../schemas.js";
import { resolveMedia, type ApiParams, type UploadFile } from "../telegram.js";

/** Prepares a single media param: a string (URL/file_id) or a file for multipart. */
async function mediaParam(field: string, input: string, params: ApiParams, files: Record<string, UploadFile>): Promise<void> {
  const r = await resolveMedia(input);
  if (r.kind === "ref") params[field] = r.value;
  else files[field] = r.file;
}

interface SingleMediaSpec {
  tool: string;
  title: string;
  apiMethod: string;
  field: string;
  summary: string;
  notes: string;
  extraShape: z.ZodRawShape;
  withCaption: boolean;
  withSpoiler: boolean;
  withButtons: boolean;
}

const singleMediaSpecs: SingleMediaSpec[] = [
  {
    tool: "telegram_send_photo", title: "Send photo", apiMethod: "sendPhoto", field: "photo",
    summary: "Publish a single photo with optional caption and buttons (Bot API sendPhoto).",
    notes: "JPEG/PNG/WEBP up to 10 MB; max 10000 px total (w+h). Use telegram_send_media_group for 2–10 photos/videos in one post.",
    extraShape: {}, withCaption: true, withSpoiler: true, withButtons: true,
  },
  {
    tool: "telegram_send_video", title: "Send video", apiMethod: "sendVideo", field: "video",
    summary: "Publish a single video (MP4) with optional caption and buttons (Bot API sendVideo).",
    notes: "Up to 50 MB via upload. Optional width/height/duration help Telegram render the player; supports_streaming enables playback before full download.",
    extraShape: {
      duration: z.number().int().positive().optional().describe("Duration in seconds"),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      supports_streaming: z.boolean().optional(),
      cover: mediaInputSchema.optional().describe("Cover image (URL, local path or file_id)"),
    },
    withCaption: true, withSpoiler: true, withButtons: true,
  },
  {
    tool: "telegram_send_animation", title: "Send GIF / animation", apiMethod: "sendAnimation", field: "animation",
    summary: "Publish a GIF or soundless MP4 as an animation (Bot API sendAnimation).",
    notes: "Up to 50 MB.",
    extraShape: {}, withCaption: true, withSpoiler: true, withButtons: true,
  },
  {
    tool: "telegram_send_document", title: "Send document / file", apiMethod: "sendDocument", field: "document",
    summary: "Publish any file (PDF, ZIP, CSV, …) as a document with optional caption and buttons (Bot API sendDocument).",
    notes: "Up to 50 MB via upload (20 MB via URL). Set disable_content_type_detection=true to keep e.g. MP3/GIF as plain files.",
    extraShape: {
      thumbnail: mediaInputSchema.optional().describe("Custom thumbnail JPEG ≤200 KB, ≤320px"),
      disable_content_type_detection: z.boolean().optional(),
    },
    withCaption: true, withSpoiler: false, withButtons: true,
  },
  {
    tool: "telegram_send_audio", title: "Send audio track", apiMethod: "sendAudio", field: "audio",
    summary: "Publish an audio file (MP3/M4A) shown as a music track with player, title and performer (Bot API sendAudio).",
    notes: "Up to 50 MB. For voice-style messages use telegram_send_voice.",
    extraShape: {
      title: z.string().max(200).optional().describe("Track title"),
      performer: z.string().max(200).optional().describe("Performer / artist"),
      duration: z.number().int().positive().optional(),
      thumbnail: mediaInputSchema.optional().describe("Cover art JPEG ≤200 KB, ≤320px"),
    },
    withCaption: true, withSpoiler: false, withButtons: true,
  },
  {
    tool: "telegram_send_voice", title: "Send voice message", apiMethod: "sendVoice", field: "voice",
    summary: "Publish a voice message (OGG/Opus or MP3/M4A) rendered as a voice bubble (Bot API sendVoice).",
    notes: "Up to 50 MB. Caption and buttons are allowed.",
    extraShape: { duration: z.number().int().positive().optional() },
    withCaption: true, withSpoiler: false, withButtons: true,
  },
  {
    tool: "telegram_send_video_note", title: "Send video note (circle)", apiMethod: "sendVideoNote", field: "video_note",
    summary: "Publish a round video note ('circle') (Bot API sendVideoNote).",
    notes: "Square MP4 up to 60 s, up to 1 MB recommended. Caption and inline buttons are NOT supported — send a separate message if you need text.",
    extraShape: {
      duration: z.number().int().positive().max(60).optional(),
      length: z.number().int().positive().optional().describe("Video width/height (it is square)"),
    },
    withCaption: false, withSpoiler: false, withButtons: false,
  },
];

const MEDIA_GROUP_ITEM_TYPES = ["photo", "video", "document", "audio"] as const;

const MediaGroupInput = z
  .object({
    items: z
      .array(
        z
          .object({
            type: z.enum(MEDIA_GROUP_ITEM_TYPES).describe("Item type. photo/video can be mixed; documents only with documents; audio only with audio."),
            media: mediaInputSchema,
            has_spoiler: z.boolean().optional().describe("Blur this item (photo/video only)"),
            caption: z.string().max(1024).optional().describe("Per-item caption. Usually set only on the first item — it is shown as the album caption."),
          })
          .strict(),
      )
      .min(2)
      .max(10)
      .describe("2–10 media items"),
    caption: z.string().max(1024).optional().describe("Album caption (applied to the first item if it has no own caption)"),
    parse_mode: parseModeSchema,
    show_caption_above_media: z.boolean().optional().describe("Show caption above the album"),
    chat_id: chatIdSchema,
    reply_to_message_id: sendOptionsShape.reply_to_message_id,
    disable_notification: sendOptionsShape.disable_notification,
    protect_content: sendOptionsShape.protect_content,
  })
  .strict();

const PaidMediaInput = z
  .object({
    star_count: z.number().int().min(1).max(10000).describe("Price in Telegram Stars (1–10000)"),
    items: z
      .array(z.object({ type: z.enum(["photo", "video"]), media: mediaInputSchema }).strict())
      .min(1)
      .max(10)
      .describe("1–10 photos/videos hidden behind the paywall"),
    payload: z.string().max(128).optional().describe("Bot-defined payload for tracking purchases"),
    ...captionShape,
    ...sendOptionsShape,
  })
  .strict();

export function registerMediaTools(server: McpServer, ctx: AppContext): void {
  for (const spec of singleMediaSpecs) {
    const shape: z.ZodRawShape = {
      [spec.field]: mediaInputSchema,
      ...spec.extraShape,
      ...(spec.withCaption ? captionShape : {}),
      ...(spec.withSpoiler ? spoilerShape : {}),
      chat_id: sendOptionsShape.chat_id,
      ...(spec.withButtons ? { buttons: sendOptionsShape.buttons } : {}),
      reply_to_message_id: sendOptionsShape.reply_to_message_id,
      disable_notification: sendOptionsShape.disable_notification,
      protect_content: sendOptionsShape.protect_content,
    };
    const schema = z.object(shape).strict();

    server.registerTool(
      spec.tool,
      {
        title: spec.title,
        description: `${spec.summary}

${spec.field}: public http(s) URL, absolute local file path (uploaded by the server) or Telegram file_id.
${spec.notes}

Returns: { message_id, chat_id, chat_title, date, kind, text (caption), file_ids, link }. Reuse file_ids to resend the same media without re-uploading.`,
        inputSchema: schema,
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      safe(async (raw) => {
        const p = raw as Record<string, unknown>;
        const params: ApiParams = { chat_id: resolveChatId(ctx, p.chat_id as string | number | undefined) };
        const files: Record<string, UploadFile> = {};
        await mediaParam(spec.field, p[spec.field] as string, params, files);
        for (const side of ["thumbnail", "cover"] as const) {
          if (typeof p[side] === "string") await mediaParam(side, p[side] as string, params, files);
        }
        for (const k of Object.keys(spec.extraShape)) {
          if (k !== "thumbnail" && k !== "cover" && p[k] !== undefined) params[k] = p[k] as string | number | boolean;
        }
        if (spec.withCaption) {
          params.caption = p.caption as string | undefined;
          params.parse_mode = toParseMode(p.parse_mode as "HTML" | "MarkdownV2" | "none");
          params.show_caption_above_media = p.show_caption_above_media as boolean | undefined;
        }
        if (spec.withSpoiler) params.has_spoiler = p.has_spoiler as boolean | undefined;
        if (spec.withButtons) params.reply_markup = toReplyMarkup(p.buttons as z.infer<typeof sendOptionsShape.buttons>);
        params.reply_to_message_id = p.reply_to_message_id as number | undefined;
        params.disable_notification = p.disable_notification as boolean | undefined;
        params.protect_content = p.protect_content as boolean | undefined;
        const msg = await ctx.client.call(spec.apiMethod, params, files);
        return messageResult(msg);
      }),
    );
  }

  server.registerTool(
    "telegram_send_media_group",
    {
      title: "Send album (media group)",
      description: `Publish an album of 2–10 items as ONE post (Bot API sendMediaGroup).

Photos and videos can be mixed; documents only with documents; audio only with audio. The album caption is taken from 'caption' (or the first item's caption). has_spoiler blurs individual items.

Limitations: inline buttons are NOT supported for albums — send telegram_send_message with buttons right after (optionally reply_to_message_id = first album message id). show_caption_above_media is applied to every item (Telegram requires it to be uniform).

Returns: { count, messages:[{ message_id, media_group_id, file_ids, link }, …] }.`,
      inputSchema: MediaGroupInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    safe(async (p) => {
      const files: Record<string, UploadFile> = {};
      const media = await Promise.all(
        p.items.map(async (item, i) => {
          const r = await resolveMedia(item.media);
          let ref: string;
          if (r.kind === "ref") ref = r.value;
          else {
            const key = `file${i}`;
            files[key] = r.file;
            ref = `attach://${key}`;
          }
          const caption = item.caption ?? (i === 0 ? p.caption : undefined);
          return {
            type: item.type,
            media: ref,
            ...(caption ? { caption, parse_mode: toParseMode(p.parse_mode) } : {}),
            ...(item.has_spoiler && (item.type === "photo" || item.type === "video") ? { has_spoiler: true } : {}),
            ...(p.show_caption_above_media !== undefined ? { show_caption_above_media: p.show_caption_above_media } : {}),
          };
        }),
      );
      const msgs = await ctx.client.call<unknown[]>(
        "sendMediaGroup",
        {
          chat_id: resolveChatId(ctx, p.chat_id),
          media,
          reply_to_message_id: p.reply_to_message_id,
          disable_notification: p.disable_notification,
          protect_content: p.protect_content,
        },
        files,
      );
      return messagesResult(msgs);
    }),
  );

  server.registerTool(
    "telegram_send_paid_media",
    {
      title: "Send paid media (Stars paywall)",
      description: `Publish photos/videos that subscribers unlock for Telegram Stars (Bot API sendPaidMedia). Channels only.

Media previews are blurred until paid; star_count is the price (1–10000). Caption and inline buttons are supported. Revenue accrues to the channel's Stars balance.

Returns: { message_id, kind:'paid_media', link }.`,
      inputSchema: PaidMediaInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    safe(async (p) => {
      const files: Record<string, UploadFile> = {};
      const media = await Promise.all(
        p.items.map(async (item, i) => {
          const r = await resolveMedia(item.media);
          if (r.kind === "ref") return { type: item.type, media: r.value };
          const key = `file${i}`;
          files[key] = r.file;
          return { type: item.type, media: `attach://${key}` };
        }),
      );
      const msg = await ctx.client.call(
        "sendPaidMedia",
        {
          chat_id: resolveChatId(ctx, p.chat_id),
          star_count: p.star_count,
          media,
          payload: p.payload,
          caption: p.caption,
          parse_mode: toParseMode(p.parse_mode),
          show_caption_above_media: p.show_caption_above_media,
          reply_markup: toReplyMarkup(p.buttons),
          reply_to_message_id: p.reply_to_message_id,
          disable_notification: p.disable_notification,
          protect_content: p.protect_content,
        },
        files,
      );
      return messageResult(msg);
    }),
  );
}
