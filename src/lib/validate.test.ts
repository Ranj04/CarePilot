// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readJsonObject, RequestBodyError } from "./validate";

function chunkedRequest(chunks: string[]): Request {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  // No Content-Length header: the cap must be enforced while streaming.
  return new Request("http://localhost/api/test", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit);
}

describe("readJsonObject", () => {
  it("rejects a chunked body over the cap without Content-Length", async () => {
    const request = chunkedRequest(['{"a":"', "x".repeat(600), "x".repeat(600), '"}']);
    expect(request.headers.get("content-length")).toBeNull();
    await expect(readJsonObject(request, 1024)).rejects.toMatchObject({ status: 413 });
  });

  it("parses a chunked body under the cap", async () => {
    const request = chunkedRequest(['{"patientId":', '"maya"}']);
    await expect(readJsonObject(request, 1024)).resolves.toEqual({ patientId: "maya" });
  });

  it("rejects non-object JSON", async () => {
    const request = chunkedRequest(["[1,2]"]);
    await expect(readJsonObject(request, 1024)).rejects.toBeInstanceOf(RequestBodyError);
  });
});
