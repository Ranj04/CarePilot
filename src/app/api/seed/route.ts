import { NextResponse } from "next/server";
import type { SeedResponse } from "@/lib/contract";
import { seedPatient } from "@/lib/seed";
import { checkRateLimit } from "@/lib/rate-limit";
import { readJsonObject, readPatientId, RequestBodyError } from "@/lib/validate";

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(req: Request): Promise<NextResponse<SeedResponse>> {
  const rateLimit = checkRateLimit("seed", req, 10);
  if (rateLimit.limited) {
    return NextResponse.json(
      { ok: false, nodeCount: 0, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  let patientId: string;
  try {
    const body = await readJsonObject(req, MAX_BODY_BYTES);
    patientId = readPatientId(body, "maya");
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { ok: false, nodeCount: 0, error: error.message },
        { status: error.status },
      );
    }
    console.error("[seed] request parsing failed", error);
    return NextResponse.json(
      { ok: false, nodeCount: 0, error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  try {
    const nodeCount = await seedPatient(patientId);
    return NextResponse.json({ ok: true, nodeCount });
  } catch (error) {
    console.error("[seed]", error);
    return NextResponse.json(
      { ok: false, nodeCount: 0, error: "Upstream service error" },
      { status: 502 },
    );
  }
}
