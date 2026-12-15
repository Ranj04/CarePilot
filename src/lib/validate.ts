import type { ChatTurn } from "./contract";

export class RequestBodyError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413,
  ) {
    super(message);
  }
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

  let text: string;
  try {
    text = await req.text();
  } catch {
    throw new RequestBodyError("Invalid JSON body", 400);
  }

  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new RequestBodyError("Request body too large", 413);
  }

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
