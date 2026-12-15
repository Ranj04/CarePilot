// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import { collectOps, traceOp } from "./trace";

describe("collectOps", () => {
  it("isolates operations from concurrent collectors", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = collectOps(async () => {
      traceOp("recall", "first-start", "one", 1);
      await gate;
      traceOp("write", "first-end", "two", 2);
      return "first-result";
    });
    const second = collectOps(async () => {
      traceOp("traverse", "second-start", "three", 3);
      releaseFirst();
      await Promise.resolve();
      traceOp("write", "second-end", "four", 4);
      return "second-result";
    });

    const [firstCollected, secondCollected] = await Promise.all([first, second]);

    expect(firstCollected.result).toBe("first-result");
    expect(firstCollected.ops.map((op) => op.label)).toEqual(["first-start", "first-end"]);
    expect(secondCollected.result).toBe("second-result");
    expect(secondCollected.ops.map((op) => op.label)).toEqual(["second-start", "second-end"]);
    logSpy.mockRestore();
  });
});
