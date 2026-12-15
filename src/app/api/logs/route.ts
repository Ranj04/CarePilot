import { NextResponse } from "next/server";
import { flushOps } from "@/lib/trace";

export async function GET(): Promise<NextResponse> {
  if (process.env.NODE_ENV === "production" && process.env.ENABLE_TRACE_LOGS !== "1") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const ops = flushOps();
  return NextResponse.json({
    exported: new Date().toISOString(),
    opCount: ops.length,
    ops,
  });
}
