import { AsyncLocalStorage } from "node:async_hooks";
import type { MemoryOp } from "./contract";

const BUFFER_SIZE = 50;
const ring: MemoryOp[] = [];
const collectors = new AsyncLocalStorage<MemoryOp[]>();

export async function collectOps<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; ops: MemoryOp[] }> {
  const ops: MemoryOp[] = [];
  const result = await collectors.run(ops, fn);
  return { result, ops };
}

export function traceOp(
  op: MemoryOp["op"],
  label: string,
  detail: string,
  ms: number,
): MemoryOp {
  const entry: MemoryOp = { op, label, detail, ms, ts: new Date().toISOString() };
  collectors.getStore()?.push(entry);
  ring.push(entry);
  if (ring.length > BUFFER_SIZE) ring.shift();
  console.log(`[hydra] ${op} | ${label} | ${ms}ms | ${detail.slice(0, 120)}`);
  return entry;
}

export function flushOps(): MemoryOp[] {
  return [...ring];
}
