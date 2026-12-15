// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { upsertNode } from "./hydra";

const node = {
  nodeId: "symptom-cough",
  kind: "Symptom" as const,
  label: "cough",
  text: "A cough",
};

describe("HydraDB request failures", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("fails closed with a clear error when HYDRADB_API_KEY is missing", async () => {
    vi.stubEnv("HYDRADB_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(upsertNode(node)).rejects.toThrow("HYDRADB_API_KEY is not set");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a non-ok non-JSON response without attempting JSON parsing", async () => {
    vi.stubEnv("HYDRADB_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () =>
      new Response("gateway unavailable", { status: 503 }),
    ));

    await expect(upsertNode(node)).rejects.toThrow(/HydraDB .* 503: gateway unavailable/);
    await expect(upsertNode(node)).rejects.not.toThrow(/JSON/);
  });
});
