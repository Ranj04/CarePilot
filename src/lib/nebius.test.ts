// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { getClient } from "./nebius";

describe("getClient", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("fails closed with a clear error when NEBIUS_API_KEY is missing", () => {
    vi.stubEnv("NEBIUS_API_KEY", "   ");

    expect(() => getClient()).toThrow("NEBIUS_API_KEY is not set");
  });
});
