// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  contextRecall: vi.fn(),
  relate: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("./memory", () => mocks);

import { dispatchTool } from "./tools";

describe("dispatchTool validation", () => {
  beforeEach(() => {
    mocks.contextRecall.mockReset();
    mocks.relate.mockReset();
    mocks.capture.mockReset();
  });

  it.each([
    ["recall_context", { query: "" }],
    ["recall_context", { query: "valid", kinds: ["NotAKind"] }],
    ["find_related", { memoryId: "" }],
    ["find_related", { memoryId: "id", rel: 123 }],
    ["remember", { events: "not-an-array" }],
    ["remember", { events: [{ kind: "Patient", label: "x", text: "y" }] }],
    ["remember", { events: [{ kind: "Symptom", label: "x".repeat(101), text: "y" }] }],
    ["remember", { events: [{ kind: "Symptom", label: "x", text: "y", relations: Array(11).fill({ rel: "R", toLabel: "T" }) }] }],
  ])("returns an Error string for invalid %s arguments", async (name, args) => {
    const result = await dispatchTool(name, args, "patient");

    expect(result).toMatch(/^Error:/);
  });

  it("does not call memory functions for invalid arguments", async () => {
    await dispatchTool("recall_context", { query: "x".repeat(501) }, "patient");
    await dispatchTool("find_related", { memoryId: "x".repeat(201) }, "patient");
    await dispatchTool("remember", { events: Array(11).fill({}) }, "patient");

    expect(mocks.contextRecall).not.toHaveBeenCalled();
    expect(mocks.relate).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });
});
