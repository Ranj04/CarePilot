import { NextResponse } from "next/server";
import { capture } from "@/lib/memory";
import { checkRateLimit } from "@/lib/rate-limit";
import { readJsonObject, readPatientId, RequestBodyError } from "@/lib/validate";

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(req: Request): Promise<NextResponse<{ ok: boolean; patientId: string; error?: string }>> {
  const rateLimit = checkRateLimit("init", req, 10);
  if (rateLimit.limited) {
    return NextResponse.json(
      { ok: false, patientId: "", error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  let patientId: string;
  try {
    const body = await readJsonObject(req, MAX_BODY_BYTES);
    patientId = readPatientId(body, `cold-${Date.now()}`);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { ok: false, patientId: "", error: error.message },
        { status: error.status },
      );
    }
    console.error("[init] request parsing failed", error);
    return NextResponse.json(
      { ok: false, patientId: "", error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  try {
    await capture(
      [{
        kind: "Patient",
        label: patientId,
        text: `New patient session started for ${patientId}.`,
      }],
      patientId,
    );
    return NextResponse.json({ ok: true, patientId });
  } catch (error) {
    console.error("[init]", error);
    return NextResponse.json(
      { ok: false, patientId, error: "Upstream service error" },
      { status: 502 },
    );
  }
}
