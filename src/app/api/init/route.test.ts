// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({ capture: vi.fn() }));

vi.mock("@/lib/memory", () => ({ capture: mocks.capture }));

import { POST } from "./route";

function request(body: string): Request {
  return new Request("http://localhost/api/init", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.3, 10.0.0.1" },
    body,
  });
}

describe("POST /api/init", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.capture.mockReset();
    mocks.capture.mockResolvedValue(["patient"]);
  });

  it("rejects malformed JSON with the init response shape", async () => {
    const response = await POST(request("null"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, patientId: "", error: "Invalid JSON body" });
  });

  it("rejects an oversized body", async () => {
    const response = await POST(request(JSON.stringify({ padding: "x".repeat(64 * 1024) })));

    expect(response.status).toBe(413);
    expect((await response.json()).error).toBe("Request body too large");
  });

  it("rejects an invalid patientId", async () => {
    const response = await POST(request(JSON.stringify({ patientId: "" })));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid patientId");
  });

  it("returns a generic 502 without leaking upstream details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.capture.mockRejectedValueOnce(new Error("database internals"));

    const response = await POST(request(JSON.stringify({ patientId: "cold-user" })));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body).toEqual({ ok: false, patientId: "cold-user", error: "Upstream service error" });
    expect(JSON.stringify(body)).not.toContain("database internals");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rate limits the eleventh request", async () => {
    for (let index = 0; index < 10; index += 1) {
      expect((await POST(request("{}"))).status).toBe(200);
    }

    const response = await POST(request("{}"));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeTruthy();
  });
});
