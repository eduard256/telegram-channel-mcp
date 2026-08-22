/**
 * Thin Telegram Bot API client.
 * - JSON requests when there are no files; multipart/form-data when there are.
 * - Media is accepted as a URL, a local path or a file_id (see resolveMedia).
 */
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";

const API_BASE = "https://api.telegram.org";
const REQUEST_TIMEOUT_MS = 60_000;

export class TelegramApiError extends Error {
  constructor(
    public readonly method: string,
    public readonly code: number,
    public readonly description: string,
    public readonly retryAfter?: number,
  ) {
    super(`Telegram API ${method} failed (${code}): ${description}`);
  }
}

type Primitive = string | number | boolean;
export type ApiParams = Record<string, Primitive | object | undefined | null>;

interface TelegramResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

/** A file to upload via multipart. */
export interface UploadFile {
  blob: Blob;
  filename: string;
}

/** Result of resolving media: either a string (URL/file_id) or a file to upload. */
export type ResolvedMedia = { kind: "ref"; value: string } | { kind: "upload"; file: UploadFile };

const MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav",
  pdf: "application/pdf", zip: "application/zip", txt: "text/plain", csv: "text/csv", json: "application/json",
  tgs: "application/x-tgsticker",
};

function mimeFor(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

/**
 * Resolves a media input:
 * - http(s)://… -> Telegram downloads it itself;
 * - an existing local path -> we read it and upload it;
 * - otherwise we assume it is a file_id previously issued by Telegram.
 */
export async function resolveMedia(input: string): Promise<ResolvedMedia> {
  if (/^https?:\/\//i.test(input)) return { kind: "ref", value: input };
  if (input.startsWith("/") || input.startsWith("./") || input.startsWith("~/") || /^[A-Za-z]:\\/.test(input)) {
    const path = input.startsWith("~/") ? input.replace("~", process.env.HOME ?? "") : input;
    try {
      const st = await stat(path);
      if (!st.isFile()) throw new Error(`Path is not a file: ${path}`);
      const buf = await readFile(path);
      const filename = basename(path);
      return { kind: "upload", file: { blob: new Blob([buf], { type: mimeFor(filename) }), filename } };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        throw new Error(`Local file not found: ${path}. Pass an absolute path to an existing file, an http(s) URL, or a Telegram file_id.`);
      }
      throw err;
    }
  }
  return { kind: "ref", value: input };
}

export class TelegramClient {
  constructor(private readonly token: string) {
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN is empty");
  }

  /**
   * Calls an API method. `files` holds the multipart files; `params` references them by key
   * (e.g. params.photo = "attach://photo" with files.photo = {...}) or they are sent as a field directly.
   */
  async call<T>(method: string, params: ApiParams = {}, files: Record<string, UploadFile> = {}): Promise<T> {
    const url = `${API_BASE}/bot${this.token}/${method}`;
    const hasFiles = Object.keys(files).length > 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    let res: Response;
    try {
      if (hasFiles) {
        const form = new FormData();
        for (const [k, v] of Object.entries(params)) {
          if (v === undefined || v === null) continue;
          form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
        }
        for (const [k, f] of Object.entries(files)) form.append(k, f.blob, f.filename);
        res = await fetch(url, { method: "POST", body: form, signal: controller.signal });
      } else {
        const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null));
        res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(clean),
          signal: controller.signal,
        });
      }
    } catch (err) {
      clearTimeout(timer);
      const msg = err instanceof Error && err.name === "AbortError" ? `request timed out after ${REQUEST_TIMEOUT_MS}ms` : String(err);
      throw new TelegramApiError(method, 0, `network error: ${msg}`);
    }
    clearTimeout(timer);

    let body: TelegramResponse<T>;
    try {
      body = (await res.json()) as TelegramResponse<T>;
    } catch {
      throw new TelegramApiError(method, res.status, `non-JSON response (HTTP ${res.status})`);
    }
    if (!body.ok || body.result === undefined) {
      throw new TelegramApiError(method, body.error_code ?? res.status, body.description ?? "unknown error", body.parameters?.retry_after);
    }
    return body.result;
  }
}

/** Turns an error into a message the agent can understand, with a hint on what to do. */
export function describeError(err: unknown): string {
  if (err instanceof TelegramApiError) {
    const d = err.description.toLowerCase();
    let hint = "";
    if (err.code === 401) hint = "Bot token is invalid. Check TELEGRAM_BOT_TOKEN.";
    else if (d.includes("chat not found")) hint = "Check chat_id (channel id like -100… or @username) and make sure the bot is added to the channel.";
    else if (d.includes("not enough rights") || d.includes("need administrator rights") || err.code === 403)
      hint = "The bot must be an administrator of the channel with 'Post messages' permission (and 'Edit'/'Delete' for those actions).";
    else if (err.code === 429) hint = `Rate limited. Retry after ${err.retryAfter ?? "a few"} seconds.`;
    else if (d.includes("can't parse entities")) hint = "The text has invalid HTML/MarkdownV2 markup. Fix the tags or set parse_mode to 'none'.";
    else if (d.includes("message is not modified")) hint = "New content is identical to the current one — nothing to change.";
    else if (d.includes("message can't be edited") || d.includes("message to edit not found"))
      hint = "Only messages posted by this bot can be edited; check message_id.";
    else if (d.includes("message to delete not found")) hint = "Check message_id; it may already be deleted.";
    else if (d.includes("wrong file identifier") || d.includes("failed to get http url content"))
      hint = "Media must be a public http(s) URL, an existing local file path, or a valid Telegram file_id.";
    else if (d.includes("show_caption_above_media must be the same"))
      hint = "In a media group show_caption_above_media is applied to all items at once; the server already does that — report this as a bug.";
    return `Error: ${err.description} (${err.method}, code ${err.code}).${hint ? " " + hint : ""}`;
  }
  return `Error: ${err instanceof Error ? err.message : String(err)}`;
}
