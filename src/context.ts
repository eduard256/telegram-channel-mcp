/** Configuration from the environment plus the shared client. */
import { TelegramClient } from "./telegram.js";

export interface AppContext {
  client: TelegramClient;
  defaultChatId?: string;
}

export function createContext(): AppContext {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.error("ERROR: TELEGRAM_BOT_TOKEN environment variable is required");
    process.exit(1);
  }
  const defaultChatId = process.env.TELEGRAM_CHAT_ID?.trim() || undefined;
  if (!defaultChatId) console.error("WARN: TELEGRAM_CHAT_ID is not set — every tool call must pass chat_id explicitly");
  return { client: new TelegramClient(token), defaultChatId };
}

/** Returns the chat_id from the params or the default one; throws a clear error if neither is set. */
export function resolveChatId(ctx: AppContext, chatId?: string | number): string | number {
  if (chatId !== undefined && chatId !== "") return chatId;
  if (ctx.defaultChatId) return ctx.defaultChatId;
  throw new Error("chat_id is required: pass it explicitly or set TELEGRAM_CHAT_ID env var (e.g. -1001234567890 or @channel).");
}
