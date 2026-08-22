/** Building tool responses: a short text plus structuredContent. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { describeError } from "./telegram.js";

/** The minimal projection of a Telegram Message that we return to the agent. */
export interface MessageSummary {
  message_id: number;
  chat_id: number | string;
  chat_title?: string;
  date: string;
  kind: string;
  text?: string;
  media_group_id?: string;
  file_ids?: Record<string, string>;
  link?: string;
}

interface RawMessage {
  message_id: number;
  date: number;
  media_group_id?: string;
  chat: { id: number; title?: string; username?: string; type: string };
  text?: string;
  caption?: string;
  photo?: Array<{ file_id: string }>;
  video?: { file_id: string };
  document?: { file_id: string };
  audio?: { file_id: string };
  animation?: { file_id: string };
  voice?: { file_id: string };
  video_note?: { file_id: string };
  sticker?: { file_id: string };
  poll?: { id: string; question: string; type: string };
  paid_media?: { star_count: number };
}

const KIND_FIELDS = ["photo", "video", "document", "audio", "animation", "voice", "video_note", "sticker", "poll", "paid_media", "text"] as const;

export function summarizeMessage(raw: unknown): MessageSummary {
  const m = raw as RawMessage;
  const kind = KIND_FIELDS.find((k) => (m as unknown as Record<string, unknown>)[k] !== undefined) ?? "unknown";
  const file_ids: Record<string, string> = {};
  if (m.photo?.length) file_ids.photo = m.photo[m.photo.length - 1]!.file_id;
  for (const k of ["video", "document", "audio", "animation", "voice", "video_note", "sticker"] as const) {
    const f = m[k];
    if (f) file_ids[k] = f.file_id;
  }
  const summary: MessageSummary = {
    message_id: m.message_id,
    chat_id: m.chat.id,
    chat_title: m.chat.title,
    date: new Date(m.date * 1000).toISOString(),
    kind,
  };
  const text = m.text ?? m.caption;
  if (text) summary.text = text.length > 200 ? text.slice(0, 200) + "…" : text;
  if (m.media_group_id) summary.media_group_id = m.media_group_id;
  if (Object.keys(file_ids).length) summary.file_ids = file_ids;
  if (m.chat.username) summary.link = `https://t.me/${m.chat.username}/${m.message_id}`;
  return summary;
}

export function okResult(text: string, structured?: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text }],
    ...(structured ? { structuredContent: structured } : {}),
  };
}

export function errorResult(err: unknown): CallToolResult {
  return { content: [{ type: "text", text: describeError(err) }], isError: true };
}

export function messageResult(raw: unknown, verb = "Sent"): CallToolResult {
  const s = summarizeMessage(raw);
  const line = `${verb} ${s.kind} message_id=${s.message_id} to chat ${s.chat_title ?? s.chat_id}${s.link ? ` (${s.link})` : ""}`;
  return okResult(line, s as unknown as Record<string, unknown>);
}

export function messagesResult(raws: unknown[], verb = "Sent"): CallToolResult {
  const items = raws.map(summarizeMessage);
  const ids = items.map((i) => i.message_id).join(", ");
  const first = items[0];
  const line = `${verb} ${items.length} messages (ids: ${ids}) to chat ${first?.chat_title ?? first?.chat_id ?? "?"}${first?.link ? ` (${first.link})` : ""}`;
  return okResult(line, { count: items.length, messages: items });
}

/** Wraps a handler: any exception becomes a readable error result. */
export function safe<T>(fn: (args: T) => Promise<CallToolResult>): (args: T) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (err) {
      return errorResult(err);
    }
  };
}
