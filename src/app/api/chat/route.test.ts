// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/rate-limit";

const mocks = vi.hoisted(() => ({ runAgent: vi.fn() }));

vi.mock("@/lib/agent", () => ({ runAgent: mocks.runAgent }));

import { POST } from "./route";

function request(body: string): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.1" },
    body,
  });
}

describe("POST /api/chat", () => {
  beforeEach(() => {
    resetRateLimits();
    mocks.runAgent.mockReset();
    mocks.runAgent.mockResolvedValue({ reply: "ok", memoryOps: [] });
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(request("{"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ reply: "Invalid JSON body", memoryOps: [] });
  });

  it("rejects an oversized body", async () => {
    const response = await POST(request(JSON.stringify({ message: "x".repeat(256 * 1024) })));

    expect(response.status).toBe(413);
    expect((await response.json()).reply).toBe("Request body too large");
  });

  it("accepts 20 full-length history turns plus a message", async () => {
    const history = Array.from({ length: 20 }, (_, index) => ({
      role: index % 2 === 0 ? "user" : "assistant",
      content: "y".repeat(4000),
    }));
    const response = await POST(request(JSON.stringify({ message: "x".repeat(2000), history })));

    expect(response.status).toBe(200);
  });

  it("rejects an invalid patientId", async () => {
    const response = await POST(request(JSON.stringify({ patientId: "bad id", message: "hello" })));

    expect(response.status).toBe(400);
    expect((await response.json()).reply).toBe("Invalid patientId");
  });

  it("rejects an empty message", async () => {
    const response = await POST(request(JSON.stringify({ message: "   " })));

    expect(response.status).toBe(400);
    expect((await response.json()).reply).toBe("Invalid message");
  });

  it("filters history, truncates content, and keeps the last 20 valid turns", async () => {
    const history = [
      { role: "system", content: "discard" },
      { role: "user", content: 123 },
      ...Array.from({ length: 22 }, (_, index) => ({
        role: index % 2 === 0 ? "user" : "assistant",
        content: index === 2 ? "z".repeat(4005) : `turn-${index}`,
      })),
    ];

    const response = await POST(request(JSON.stringify({ message: "hello", history })));

    expect(response.status).toBe(200);
    const passedHistory = mocks.runAgent.mock.calls[0][2];
    expect(passedHistory).toHaveLength(20);
    expect(passedHistory[0]).toEqual({ role: "user", content: "z".repeat(4000) });
    expect(passedHistory.at(-1)).toEqual({ role: "assistant", content: "turn-21" });
  });

  it("returns a generic 502 without leaking upstream details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.runAgent.mockRejectedValueOnce(new Error("secret upstream detail"));

    const response = await POST(request(JSON.stringify({ message: "hello" })));
    const body = await response.json();

    expect(response.status).toBe(502);
    expect(body.reply).toBe("Sorry, I couldn't reach the memory or model service. Please try again.");
    expect(JSON.stringify(body)).not.toContain("secret upstream detail");
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("rate limits the twenty-first request and sets Retry-After", async () => {
    for (let index = 0; index < 20; index += 1) {
      expect((await POST(request(JSON.stringify({ message: "hello" })))).status).toBe(200);
    }

    const response = await POST(request(JSON.stringify({ message: "hello" })));

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(await response.json()).toEqual({ reply: "Too many requests", memoryOps: [] });
  });
});
