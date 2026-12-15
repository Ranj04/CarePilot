// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({ capture: vi.fn() }));

vi.mock("@/lib/memory", () => ({ capture: mocks.capture }));

import { POST } from "./route";

function request(body: string): Request {
  return new Request("http://localhost/api/import-records", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.4" },
    body,
  });
}

function validBody(patientId: string): string {
  return JSON.stringify({
    patientId,
    bundle: {
      resourceType: "Bundle",
      entry: [{ resource: { resourceType: "Condition", code: { text: "hypertension" } } }],
    },
  });
}

describe("POST /api/import-records", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.capture.mockReset();
    mocks.capture.mockResolvedValue(["memory-id"]);
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(request("{"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, error: "Invalid JSON body" });
  });

  it("rejects an oversized body", async () => {
    const response = await POST(request(JSON.stringify({ padding: "x".repeat(512 * 1024) })));

    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("Request body too large");
  });

  it("rejects an invalid patientId", async () => {
    const response = await POST(request(JSON.stringify({ patientId: "bad patient" })));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid patientId");
  });

  it("rejects bundles over 200 entries before writing", async () => {
    const response = await POST(request(JSON.stringify({
      patientId: "large-bundle",
      bundle: {
        resourceType: "Bundle",
        entry: Array.from({ length: 201 }, () => ({ resource: { resourceType: "Patient" } })),
      },
    })));

    expect(response.status).toBe(413);
    expect((await response.json()).error).toContain("200");
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("returns a generic 502 without leaking upstream details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.capture.mockRejectedValueOnce(new Error("private Hydra response"));

    const response = await POST(request(validBody("upstream-failure")));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body).toEqual({ ok: false, error: "Upstream service error" });
    expect(JSON.stringify(body)).not.toContain("private Hydra response");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rate limits the sixth request", async () => {
    for (let index = 0; index < 5; index += 1) {
      expect((await POST(request(validBody(`rate-${index}`)))).status).toBe(200);
    }

    const response = await POST(request(validBody("rate-limited")));

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
