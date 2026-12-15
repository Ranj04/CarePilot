// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({ seedPatient: vi.fn() }));

vi.mock("@/lib/seed", () => ({ seedPatient: mocks.seedPatient }));

import { POST } from "./route";

function request(body: string): Request {
  return new Request("http://localhost/api/seed", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.2" },
    body,
  });
}

describe("POST /api/seed", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.seedPatient.mockReset();
    mocks.seedPatient.mockResolvedValue(3);
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(request("not-json"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, nodeCount: 0, error: "Invalid JSON body" });
  });

  it("rejects an oversized body", async () => {
    const response = await POST(request(JSON.stringify({ padding: "x".repeat(64 * 1024) })));

    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("Request body too large");
  });

  it("rejects an invalid patientId", async () => {
    const response = await POST(request(JSON.stringify({ patientId: "bad\npatient" })));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid patientId");
  });

  it("returns a generic 502 without leaking upstream details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.seedPatient.mockRejectedValueOnce(new Error("Hydra secret"));

    const response = await POST(request(JSON.stringify({ patientId: "maya" })));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.error).toBe("Upstream service error");
    expect(JSON.stringify(body)).not.toContain("Hydra secret");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rate limits the eleventh request", async () => {
    for (let index = 0; index < 10; index += 1) {
      expect((await POST(request("{}"))).status).toBe(200);
    }

    const response = await POST(request("{}"));

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
