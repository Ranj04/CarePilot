import { NextResponse } from "next/server";
import { capture } from "@/lib/memory";
import { parseFhirBundle, type FhirBundle } from "@/lib/fhir-import";
import { checkRateLimit } from "@/lib/rate-limit";
import { collectOps } from "@/lib/trace";
import type { EdgeRel, MemoryEvent } from "@/lib/types";
import { readJsonObject, readPatientId, RequestBodyError } from "@/lib/validate";
import sampleBundle from "../../../../data/sample-fhir-bundle.json";

const MAX_BODY_BYTES = 512 * 1024;
const MAX_BUNDLE_ENTRIES = 200;
const MAX_IMPORT_PATIENTS = 1000;

// In-memory idempotency: which (patient, node) keys we've already imported, plus
// a version that bumps on every import. Reusing the stable per-(kind,label) key
// means a re-import writes nothing new — no duplicates. Resets on server
// restart, which is fine for the demo.
const importState = new Map<string, { version: number; keys: Set<string> }>();

export async function POST(req: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit("import-records", req, 5);
  if (rateLimit.limited) {
    return NextResponse.json(
      { ok: false, error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  let body: Record<string, unknown>;
  let patientId: string;
  try {
    body = await readJsonObject(req, MAX_BODY_BYTES);
    patientId = readPatientId(body, "imported-patient");
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status },
      );
    }
    console.error("[import-records] request parsing failed", error);
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  // Default to the bundled sample; a caller may pass their own (e.g. tests).
  const bundle = (body.bundle ?? sampleBundle) as FhirBundle;

  // Validate BEFORE any write — a malformed bundle must not partially corrupt.
  if (!bundle || bundle.resourceType !== "Bundle" || !Array.isArray(bundle.entry)) {
    return NextResponse.json({ ok: false, error: "Invalid FHIR bundle" }, { status: 400 });
  }
  if (bundle.entry.length > MAX_BUNDLE_ENTRIES) {
    return NextResponse.json(
      { ok: false, error: `FHIR bundle cannot exceed ${MAX_BUNDLE_ENTRIES} entries` },
      { status: 413 },
    );
  }

  const records = parseFhirBundle(bundle);
  if (records.events.length === 0) {
    return NextResponse.json(
      { ok: false, error: "No importable records found in bundle" },
      { status: 400 },
    );
  }

  // Patient node links to every imported entity (same shape buildEvents uses).
  const patientRelations: { rel: EdgeRel; toLabel: string }[] = [
    ...records.conditions.map((c) => ({ rel: "HAS_CONDITION" as EdgeRel, toLabel: c })),
    ...records.medications.map((m) => ({ rel: "TAKES" as EdgeRel, toLabel: m })),
    ...records.allergies.map((a) => ({ rel: "ALLERGIC_TO" as EdgeRel, toLabel: a })),
  ];
  const patientEvent: MemoryEvent = {
    kind: "Patient",
    label: patientId,
    text: `Patient ${records.patientName ?? patientId} connected their health records: ${records.conditions.length} condition(s), ${records.medications.length} medication(s), ${records.allergies.length} allergy(ies) imported.`,
    relations: patientRelations,
  };

  const allEvents: MemoryEvent[] = [patientEvent, ...records.events];

  // Idempotency: skip anything already imported for this patient; bump version.
  const previous = importState.get(patientId);
  const state = {
    version: previous?.version ?? 0,
    keys: new Set(previous?.keys ?? []),
  };
  state.version += 1;
  const keyOf = (e: MemoryEvent) => `${e.kind}:${e.label.toLowerCase()}`;
  const newEvents = allEvents.filter((e) => !state.keys.has(keyOf(e)));

  let memoryOps;
  try {
    const collected = await collectOps(async () => {
      if (newEvents.length) await capture(newEvents, patientId);
    });
    memoryOps = collected.ops.map((op) => ({
      ...op,
      detail: `[fhir-import] ${op.detail}`,
    }));
  } catch (error) {
    console.error("[import-records]", error);
    return NextResponse.json(
      { ok: false, error: "Upstream service error" },
      { status: 502 },
    );
  }
  for (const e of newEvents) state.keys.add(keyOf(e));
  if (!importState.has(patientId) && importState.size >= MAX_IMPORT_PATIENTS) {
    const oldestPatientId = importState.keys().next().value as string | undefined;
    if (oldestPatientId !== undefined) importState.delete(oldestPatientId);
  }
  importState.set(patientId, state);

  return NextResponse.json({
    ok: true,
    version: state.version,
    imported: {
      conditions: records.conditions.length,
      medications: records.medications.length,
      allergies: records.allergies.length,
    },
    memoryOps,
  });
}
