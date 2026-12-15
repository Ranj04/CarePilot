// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  dispatchTool: vi.fn(),
}));

vi.mock("./nebius", () => ({
  MODEL: "test-model",
  getClient: () => ({ chat: { completions: { create: mocks.create } } }),
}));

vi.mock("./tools", () => ({
  TOOL_SCHEMAS: [],
  dispatchTool: mocks.dispatchTool,
}));

import { runAgent } from "./agent";

function toolCallResponse(argumentsText: string) {
  return {
    choices: [{
      finish_reason: "tool_calls",
      message: {
        role: "assistant",
        content: null,
        tool_calls: [{
          id: "call-1",
          type: "function",
          function: { name: "recall_context", arguments: argumentsText },
        }],
      },
    }],
  };
}

function finalResponse(content: string) {
  return {
    choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
  };
}

describe("runAgent tool failures", () => {
  beforeEach(() => {
    mocks.create.mockReset();
    mocks.dispatchTool.mockReset();
  });

  it("turns malformed tool arguments into a tool error and completes the turn", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.create
      .mockResolvedValueOnce(toolCallResponse("{"))
      .mockResolvedValueOnce(finalResponse("A patient-facing reply"));

    const result = await runAgent("hello", "patient-1");

    expect(result.reply).toBe("A patient-facing reply");
    expect(mocks.dispatchTool).not.toHaveBeenCalled();
    const secondRequest = mocks.create.mock.calls[1][0];
    expect(secondRequest.messages).toContainEqual(expect.objectContaining({
      role: "tool",
      content: "Error: tool arguments were not valid JSON.",
    }));
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("turns a throwing tool into a tool error and completes the turn", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.create
      .mockResolvedValueOnce(toolCallResponse(JSON.stringify({ query: "cough" })))
      .mockResolvedValueOnce(finalResponse("Still completed"));
    mocks.dispatchTool.mockRejectedValueOnce(new Error("tool internals"));

    const result = await runAgent("hello", "patient-2");

    expect(result.reply).toBe("Still completed");
    const secondRequest = mocks.create.mock.calls[1][0];
    expect(secondRequest.messages).toContainEqual(expect.objectContaining({
      role: "tool",
      content: "Error: tool failed.",
    }));
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
