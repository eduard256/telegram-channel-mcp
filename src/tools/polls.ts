import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { resolveChatId } from "../context.js";
import { messageResult, okResult, safe } from "../format.js";
import { chatIdSchema, parseModeSchema, sendOptionsShape, toParseMode, toReplyMarkup } from "../schemas.js";

const SendPollInput = z
  .object({
    question: z.string().min(1).max(300).describe("Poll question (1–300 chars)"),
    options: z.array(z.string().min(1).max(100)).min(2).max(10).describe("2–10 answer options"),
    type: z.enum(["regular", "quiz"]).default("regular").describe("'quiz' has one correct answer and an optional explanation"),
    correct_option_id: z.number().int().min(0).max(9).optional().describe("0-based index of the correct option (required for quiz)"),
    explanation: z.string().max(200).optional().describe("Shown after answering a quiz (quiz only, max 200 chars)"),
    explanation_parse_mode: parseModeSchema,
    allows_multiple_answers: z.boolean().optional().describe("Allow selecting several options (regular polls only)"),
    is_anonymous: z.boolean().default(true).describe("Channel polls are always anonymous; keep true"),
    open_period: z.number().int().min(5).max(600).optional().describe("Auto-close after N seconds (5–600). Mutually exclusive with close_date"),
    close_date: z.number().int().positive().optional().describe("Unix timestamp when the poll closes (5 s – 10 min from now)"),
    ...sendOptionsShape,
  })
  .strict();

const StopPollInput = z
  .object({
    message_id: z.number().int().positive().describe("Message id of the poll"),
    chat_id: chatIdSchema,
    buttons: sendOptionsShape.buttons,
  })
  .strict();

interface PollResult {
  id: string;
  question: string;
  options: Array<{ text: string; voter_count: number }>;
  total_voter_count: number;
  is_closed: boolean;
  type: string;
  correct_option_id?: number;
}

export function registerPollTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "telegram_send_poll",
    {
      title: "Send poll or quiz",
      description: `Publish a poll or a quiz to the channel (Bot API sendPoll).

Regular poll: optional multiple answers. Quiz: exactly one correct_option_id plus optional explanation shown after voting. Polls in channels are always anonymous. Can auto-close via open_period or close_date.

Returns: { message_id, kind:'poll', link }. Use telegram_stop_poll to close it and get final results.`,
      inputSchema: SendPollInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    safe(async (p) => {
      if (p.type === "quiz" && p.correct_option_id === undefined) throw new Error("correct_option_id is required for quiz polls");
      if (p.correct_option_id !== undefined && p.correct_option_id >= p.options.length)
        throw new Error(`correct_option_id must be < number of options (${p.options.length})`);
      if (p.open_period && p.close_date) throw new Error("Use either open_period or close_date, not both");
      const msg = await ctx.client.call("sendPoll", {
        chat_id: resolveChatId(ctx, p.chat_id),
        question: p.question,
        options: p.options.map((text) => ({ text })),
        type: p.type,
        correct_option_id: p.type === "quiz" ? p.correct_option_id : undefined,
        explanation: p.type === "quiz" ? p.explanation : undefined,
        explanation_parse_mode: p.type === "quiz" && p.explanation ? toParseMode(p.explanation_parse_mode) : undefined,
        allows_multiple_answers: p.type === "regular" ? p.allows_multiple_answers : undefined,
        is_anonymous: p.is_anonymous,
        open_period: p.open_period,
        close_date: p.close_date,
        reply_markup: toReplyMarkup(p.buttons),
        reply_to_message_id: p.reply_to_message_id,
        disable_notification: p.disable_notification,
        protect_content: p.protect_content,
      });
      return messageResult(msg);
    }),
  );

  server.registerTool(
    "telegram_stop_poll",
    {
      title: "Stop poll",
      description: `Close a poll/quiz posted by this bot and return final results (Bot API stopPoll).

Returns: { id, question, is_closed, total_voter_count, options:[{text, voter_count}], correct_option_id? }.`,
      inputSchema: StopPollInput,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      const poll = await ctx.client.call<PollResult>("stopPoll", {
        chat_id: resolveChatId(ctx, p.chat_id),
        message_id: p.message_id,
        reply_markup: toReplyMarkup(p.buttons),
      });
      const lines = [
        `Poll closed: "${poll.question}" — ${poll.total_voter_count} voters`,
        ...poll.options.map((o, i) => `  ${i}. ${o.text}: ${o.voter_count}${poll.correct_option_id === i ? " ✓" : ""}`),
      ];
      return okResult(lines.join("\n"), poll as unknown as Record<string, unknown>);
    }),
  );
}
