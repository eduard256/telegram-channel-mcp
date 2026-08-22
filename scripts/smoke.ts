/**
 * Smoke test: starts the server over stdio, calls a few tools against a real channel
 * and deletes the test posts it created. Requires TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in the env.
 * Run: npm run smoke [-- /path/to/image.png]
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const imagePath = process.argv[2];

async function main(): Promise<void> {
  const transport = new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: process.env as Record<string, string> });
  const client = new Client({ name: "smoke", version: "0.0.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  console.log(`tools (${tools.tools.length}):`, tools.tools.map((t) => t.name).join(", "));

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as Array<{ type: string; text?: string }>).map((c) => c.text ?? "").join("\n");
    console.log(`\n> ${name}${r.isError ? " [ERROR]" : ""}\n${text}`);
    if (r.isError) throw new Error(`${name} failed`);
    return (r.structuredContent ?? {}) as Record<string, unknown>;
  };

  await call("telegram_get_chat", {});

  const created: number[] = [];
  const m1 = await call("telegram_send_message", {
    text: "<b>MCP smoke</b> - <i>formatting</i>, <tg-spoiler>spoiler</tg-spoiler>",
    buttons: [[{ text: "🟢 OK", callback_data: "ok", style: "success" }, { text: "Channel", url: "https://t.me/telegram" }]],
    disable_notification: true,
  });
  created.push(m1.message_id as number);

  await call("telegram_edit_message", { message_id: m1.message_id, text: "<b>MCP smoke</b> - edited ✏️", clear_buttons: true });

  if (imagePath) {
    const m2 = await call("telegram_send_photo", { photo: imagePath, caption: "MCP smoke photo", has_spoiler: true, disable_notification: true });
    created.push(m2.message_id as number);
    const album = await call("telegram_send_media_group", {
      items: [{ type: "photo", media: imagePath }, { type: "photo", media: m2.file_ids ? (m2.file_ids as Record<string, string>).photo : imagePath }],
      caption: "MCP smoke album",
      disable_notification: true,
    });
    for (const m of album.messages as Array<{ message_id: number }>) created.push(m.message_id);
  }

  const poll = await call("telegram_send_poll", { question: "MCP smoke?", options: ["yes", "no"], disable_notification: true });
  created.push(poll.message_id as number);
  await call("telegram_stop_poll", { message_id: poll.message_id });

  // the error must come back readable instead of crashing
  const bad = await client.callTool({ name: "telegram_send_photo", arguments: { photo: "/definitely/missing.png" } });
  console.log("\n> expected error:", (bad.content as Array<{ text?: string }>)[0]?.text);

  await call("telegram_delete_messages", { message_ids: created });

  await client.close();
  console.log("\nSMOKE OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
