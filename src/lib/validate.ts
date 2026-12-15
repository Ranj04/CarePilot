import type { ChatTurn } from "./contract";

export class RequestBodyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413,
  ) {
    super(message);
  }
}

// Reads the body chunk by chunk and stops as soon as it passes maxBytes, so a
// chunked request without Content-Length can't buffer an unbounded body.
async function readBodyText(req: Request, maxBytes: number): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyError("Request body too large", 413);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("Invalid JSON body", 400);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function readJsonObject(
  req: Request,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const contentLength = req.headers.get("content-length");
  if (contentLength !== null) {
    const declaredBytes = Number(contentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new RequestBodyError("Request body too large", 413);
    }
  }

  const text = await readBodyText(req, maxBytes);

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new RequestBodyError("Invalid JSON body", 400);
  }

  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new RequestBodyError("Invalid JSON body", 400);
  }
  return value as Record<string, unknown>;
}

function characterCount(value: string): number {
  return Array.from(value).length;
}

export function readPatientId(
  body: Record<string, unknown>,
  fallback: string,
): string {
  if (!Object.prototype.hasOwnProperty.call(body, "patientId")) return fallback;
  const patientId = body.patientId;
  if (
    typeof patientId !== "string" ||
    characterCount(patientId) < 1 ||
    characterCount(patientId) > 64 ||
    /[\s\p{Cc}\p{Cf}]/u.test(patientId)
  ) {
    throw new RequestBodyError("Invalid patientId", 400);
  }
  return patientId;
}

export function readChatMessage(body: Record<string, unknown>): string {
  if (typeof body.message !== "string") {
    throw new RequestBodyError("Invalid message", 400);
  }
  const message = body.message.trim();
  if (!message || characterCount(message) > 2000) {
    throw new RequestBodyError("Invalid message", 400);
  }
  return message;
}

export function readChatHistory(body: Record<string, unknown>): ChatTurn[] {
  if (!Object.prototype.hasOwnProperty.call(body, "history")) return [];
  if (!Array.isArray(body.history)) {
    throw new RequestBodyError("Invalid history", 400);
  }

  return body.history
    .filter(
      (item): item is ChatTurn =>
        item !== null &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        ((item as { role?: unknown }).role === "user" ||
          (item as { role?: unknown }).role === "assistant") &&
        typeof (item as { content?: unknown }).content === "string",
    )
    .slice(-20)
    .map((item) => ({ ...item, content: item.content.slice(0, 4000) }));
}
