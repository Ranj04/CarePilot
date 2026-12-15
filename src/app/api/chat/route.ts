import { NextResponse } from "next/server";
import type { ChatResponse } from "@/lib/contract";
import { runAgent } from "@/lib/agent";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  readChatHistory,
  readChatMessage,
  readJsonObject,
  readPatientId,
  RequestBodyError,
} from "@/lib/validate";

// Fits 20 history turns of 4000 characters each plus the message.
const MAX_BODY_BYTES = 256 * 1024;
const GENERIC_UPSTREAM_ERROR = "Sorry, I couldn't reach the memory or model service. Please try again.";

export async function POST(req: Request): Promise<NextResponse<ChatResponse>> {
  const rateLimit = checkRateLimit("chat", req, 20);
  if (rateLimit.limited) {
    return NextResponse.json(
      { reply: "Too many requests", memoryOps: [] },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  let message: string;
  let patientId: string;
  let history;
  try {
    body = await readJsonObject(req, MAX_BODY_BYTES);
    patientId = readPatientId(body, "maya");
    message = readChatMessage(body);
    history = readChatHistory(body);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { reply: error.message, memoryOps: [] },
        { status: error.status },
      );
    }
    console.error("[chat] request parsing failed", error);
    return NextResponse.json(
      { reply: "Invalid JSON body", memoryOps: [] },
      { status: 400 },
    );
  }

  try {
    const { reply, memoryOps } = await runAgent(message, patientId, history);
    return NextResponse.json({ reply, memoryOps });
  } catch (error) {
    console.error("[chat]", error);
    return NextResponse.json(
      { reply: GENERIC_UPSTREAM_ERROR, memoryOps: [] },
      { status: 502 },
    );
  }
}
