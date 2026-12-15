const WINDOW_MS = 60_000;
const MAX_BUCKETS = 10_000;

interface Bucket {
  count: number;
  expiresAt: number;
}

const buckets = new Map<string, Bucket>();

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || req.headers.get("x-real-ip")?.trim() || "unknown";
}

function prune(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.expiresAt <= now) buckets.delete(key);
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

export function checkRateLimit(
  route: string,
  req: Request,
  limit: number,
): { limited: false } | { limited: true; retryAfter: number } {
  const now = Date.now();
  prune(now);
  const key = `${route}:${clientIp(req)}`;
  const current = buckets.get(key);

  if (!current || current.expiresAt <= now) {
    buckets.set(key, { count: 1, expiresAt: now + WINDOW_MS });
    return { limited: false };
  }

  if (current.count >= limit) {
    return {
      limited: true,
      retryAfter: Math.max(1, Math.ceil((current.expiresAt - now) / 1000)),
    };
  }

  current.count += 1;
  return { limited: false };
}

export function resetRateLimits(): void {
  buckets.clear();
}
