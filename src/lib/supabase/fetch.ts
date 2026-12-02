export const SUPABASE_FETCH_TIMEOUT_MS = 3000;

const NETWORK_ERROR_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const NETWORK_MESSAGE_PATTERNS = [
  "fetch failed",
  "enotfound",
  "econnrefused",
  "etimedout",
  "timed out",
  "timeout",
  "aborterror",
  "was aborted",
  "could not be resolved",
  "network",
];

/**
 * Classifies whether an exception or Supabase PostgREST error object was caused
 * by connectivity / DNS / timeout failure (e.g. a paused or offline project).
 */
export function isSupabaseNetworkError(err: unknown, depth = 0): boolean {
  if (!err || depth > 4) return false;

  if (typeof err === "string") {
    const lower = err.toLowerCase();
    return NETWORK_MESSAGE_PATTERNS.some((pattern) => lower.includes(pattern));
  }

  if (typeof err !== "object") return false;

  const record = err as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return true;
  }

  const code = typeof record.code === "string" ? record.code.toUpperCase() : "";
  if (code && NETWORK_ERROR_CODES.has(code)) {
    return true;
  }

  for (const field of ["message", "details", "hint"] as const) {
    const value = record[field];
    if (typeof value === "string") {
      const lower = value.toLowerCase();
      if (NETWORK_MESSAGE_PATTERNS.some((pattern) => lower.includes(pattern))) {
        return true;
      }
    }
  }

  if ("cause" in record && record.cause) {
    return isSupabaseNetworkError(record.cause, depth + 1);
  }

  return false;
}

/**
 * Wraps `fetch` with a bounded timeout so unreachable/paused Supabase backends
 * fail fast instead of stalling uploads and serverless routes past Vercel limits.
 */
export function createTimedFetch(
  timeoutMs = SUPABASE_FETCH_TIMEOUT_MS,
  baseFetch: typeof fetch = fetch
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);

    if (init?.signal) {
      if (typeof AbortSignal.any === "function") {
        return baseFetch(input, {
          ...init,
          signal: AbortSignal.any([init.signal, timeoutSignal]),
        });
      }

      const controller = new AbortController();
      const abortFromCaller = () => controller.abort(init.signal?.reason);
      const abortFromTimeout = () => controller.abort(timeoutSignal.reason);

      if (init.signal.aborted) {
        abortFromCaller();
      } else {
        init.signal.addEventListener("abort", abortFromCaller, { once: true });
        timeoutSignal.addEventListener("abort", abortFromTimeout, { once: true });
      }

      return baseFetch(input, {
        ...init,
        signal: controller.signal,
      }).finally(() => {
        init.signal?.removeEventListener("abort", abortFromCaller);
        timeoutSignal.removeEventListener("abort", abortFromTimeout);
      });
    }

    return baseFetch(input, {
      ...init,
      signal: timeoutSignal,
    });
  };
}
