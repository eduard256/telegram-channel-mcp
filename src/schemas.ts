/** Shared zod schemas reused across the tools. */
import { z } from "zod";

export const chatIdSchema = z
  .union([z.string(), z.number()])
  .optional()
  .describe("Target chat: channel id like -1001234567890 or @username. Defaults to TELEGRAM_CHAT_ID env var.");

export const parseModeSchema = z
  .enum(["HTML", "MarkdownV2", "none"])
  .default("HTML")
  .describe(
    "Text markup. 'HTML' (default): <b>, <i>, <u>, <s>, <tg-spoiler>, <code>, <pre><code class=\"language-x\">, <blockquote>, <blockquote expandable>, <a href>. " +
      "'MarkdownV2' requires escaping of _ * [ ] ( ) ~ ` > # + - = | { } . ! characters. 'none' sends plain text.",
  );

export const mediaInputSchema = z
  .string()
  .min(1)
  .describe("Media source: public http(s) URL, absolute local file path (uploaded), or Telegram file_id.");

export const buttonSchema = z
  .object({
    text: z.string().min(1).max(64).describe("Button label"),
    url: z.string().url().optional().describe("Open this URL when pressed"),
    callback_data: z.string().min(1).max(64).optional().describe("Data sent to the bot on press (for interactive bots)"),
    copy_text: z.string().min(1).max(256).optional().describe("Text copied to clipboard when pressed"),
    style: z.enum(["primary", "success", "danger"]).optional().describe("Button color: primary=blue, success=green, danger=red (default gray)"),
  })
  .strict();

export const keyboardSchema = z
  .array(z.array(buttonSchema).min(1).max(8))
  .min(1)
  .max(100)
  .optional()
  .describe("Inline keyboard under the post: array of rows, each row is an array of buttons. Not supported for media groups and video notes.");

export type ButtonInput = z.infer<typeof buttonSchema>;
export type KeyboardInput = z.infer<typeof keyboardSchema>;

/** Options common to every post we send. */
export const sendOptionsShape = {
  chat_id: chatIdSchema,
  buttons: keyboardSchema,
  reply_to_message_id: z.number().int().positive().optional().describe("Reply to this message id in the same chat"),
  disable_notification: z.boolean().optional().describe("Send silently (subscribers get no sound)"),
  protect_content: z.boolean().optional().describe("Forbid forwarding and saving of the post"),
};

/** Media caption options. */
export const captionShape = {
  caption: z.string().max(1024).optional().describe("Caption text (max 1024 chars)"),
  parse_mode: parseModeSchema,
  show_caption_above_media: z.boolean().optional().describe("Show caption above the media instead of below"),
};

export const spoilerShape = {
  has_spoiler: z.boolean().optional().describe("Blur the media until the user taps it"),
};

/** Converts the convenience button schema into Telegram's reply_markup. */
export function toReplyMarkup(buttons: KeyboardInput): object | undefined {
  if (!buttons) return undefined;
  for (const row of buttons)
    for (const b of row)
      if ([b.url, b.callback_data, b.copy_text].filter(Boolean).length !== 1)
        throw new Error(`Button "${b.text}" must have exactly one of: url, callback_data, copy_text`);
  return {
    inline_keyboard: buttons.map((row) =>
      row.map((b) => ({
        text: b.text,
        ...(b.url ? { url: b.url } : {}),
        ...(b.callback_data ? { callback_data: b.callback_data } : {}),
        ...(b.copy_text ? { copy_text: { text: b.copy_text } } : {}),
        ...(b.style ? { style: b.style } : {}),
      })),
    ),
  };
}

export function toParseMode(mode: z.infer<typeof parseModeSchema>): string | undefined {
  return mode === "none" ? undefined : mode;
}
