import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { resolveChatId } from "../context.js";
import { okResult, safe } from "../format.js";
import { chatIdSchema } from "../schemas.js";

const GetChatInput = z.object({ chat_id: chatIdSchema }).strict();

interface ChatFullInfo {
  id: number;
  type: string;
  title?: string;
  username?: string;
  description?: string;
  invite_link?: string;
  linked_chat_id?: number;
  pinned_message?: { message_id: number; text?: string; caption?: string };
  available_reactions?: Array<{ type: string; emoji?: string }>;
  has_protected_content?: boolean;
  has_visible_history?: boolean;
  join_by_request?: boolean;
  photo?: { big_file_id: string };
}

export function registerChatTools(server: McpServer, ctx: AppContext): void {
  server.registerTool(
    "telegram_get_chat",
    {
      title: "Get channel info",
      description: `Read-only: channel details and subscriber count (Bot API getChat + getChatMemberCount).

Returns: { id, type, title, username, link, description, member_count, invite_link, linked_chat_id, pinned_message:{message_id,text}, available_reactions, has_protected_content }.
Useful to verify the bot can see the channel before posting and to learn the canonical chat id.`,
      inputSchema: GetChatInput,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    safe(async (p) => {
      const chat_id = resolveChatId(ctx, p.chat_id);
      const [chat, member_count] = await Promise.all([
        ctx.client.call<ChatFullInfo>("getChat", { chat_id }),
        ctx.client.call<number>("getChatMemberCount", { chat_id }).catch(() => undefined),
      ]);
      const out = {
        id: chat.id,
        type: chat.type,
        title: chat.title,
        username: chat.username,
        link: chat.username ? `https://t.me/${chat.username}` : undefined,
        description: chat.description,
        member_count,
        invite_link: chat.invite_link,
        linked_chat_id: chat.linked_chat_id,
        pinned_message: chat.pinned_message
          ? { message_id: chat.pinned_message.message_id, text: chat.pinned_message.text ?? chat.pinned_message.caption }
          : undefined,
        available_reactions: chat.available_reactions?.map((r) => r.emoji ?? r.type),
        has_protected_content: chat.has_protected_content,
      };
      const lines = [
        `# ${chat.title ?? chat.id} (${chat.type})`,
        `- id: ${chat.id}`,
        chat.username ? `- username: @${chat.username} — https://t.me/${chat.username}` : "",
        member_count !== undefined ? `- members: ${member_count}` : "",
        chat.description ? `- description: ${chat.description}` : "",
        out.pinned_message ? `- pinned: #${out.pinned_message.message_id} ${out.pinned_message.text ?? ""}`.trim() : "",
        chat.linked_chat_id ? `- linked discussion chat: ${chat.linked_chat_id}` : "",
      ].filter(Boolean);
      return okResult(lines.join("\n"), out);
    }),
  );
}
