const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAYS_MS = [250, 750] as const;

type FetchImplementation = typeof fetch;
type SleepImplementation = (milliseconds: number) => Promise<void>;

export interface SupabaseRetryFetchOptions {
  /** Fetch implementation to wrap; mainly useful for tests. */
  fetcher?: FetchImplementation;
  /** Sleep implementation; mainly useful for tests. */
  sleep?: SleepImplementation;
  /** Total attempts, including the first request. */
  maxAttempts?: number;
  /** Delay before each retry; the last delay is reused if more attempts are configured. */
  retryDelaysMs?: readonly number[];
}

const defaultFetcher: FetchImplementation = (input, init) => globalThis.fetch(input, init);

const defaultSleep: SleepImplementation = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  const inputMethod =
    typeof Request !== "undefined" && input instanceof Request ? input.method : "GET";
  return (init?.method ?? inputMethod).toUpperCase();
}

function isReadMethod(method: string): boolean {
  return method === "GET" || method === "HEAD";
}

function hasRetryablePayload(value: unknown): boolean {
  if (typeof value === "string") return /JWT issued at future/i.test(value);
  if (Array.isArray(value)) return value.some(hasRetryablePayload);
  if (!value || typeof value !== "object") return false;

  const record = value as Record<string, unknown>;
  if (record.code === "PGRST303") return true;

  for (const key of ["message", "msg", "error_description"]) {
    const message = record[key];
    if (typeof message === "string" && /JWT issued at future/i.test(message)) return true;
  }

  return Object.values(record).some(hasRetryablePayload);
}

async function isFutureJwtResponse(response: Response): Promise<boolean> {
  if (response.ok) return false;

  try {
    // Clone so the original response remains readable by Supabase/PostgREST.
    const body = await response.clone().text();
    if (!body) return false;

    try {
      return hasRetryablePayload(JSON.parse(body) as unknown);
    } catch {
      // Some gateways return the authentication message as plain text.
      return /JWT issued at future/i.test(body);
    }
  } catch {
    // A response that cannot be inspected is returned unchanged.
    return false;
  }
}

/**
 * Temporary bounded retry for Supabase's clock-skew response (PGRST303).
 * Only safe read methods are retried; writes and unrelated errors pass through.
 */
export function createSupabaseRetryFetch(
  options: SupabaseRetryFetchOptions = {},
): FetchImplementation {
  const fetcher = options.fetcher ?? defaultFetcher;
  const sleep = options.sleep ?? defaultSleep;
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  return async (input, init) => {
    if (!isReadMethod(requestMethod(input, init))) return fetcher(input, init);

    let response = await fetcher(input, init);
    for (let attempt = 1; attempt < maxAttempts; attempt += 1) {
      if (!(await isFutureJwtResponse(response))) return response;

      const delayIndex = Math.min(attempt - 1, retryDelaysMs.length - 1);
      await sleep(retryDelaysMs[delayIndex] ?? 0);
      response = await fetcher(input, init);
    }

    return response;
  };
}

/** Shared fetch for Supabase browser, server, service, and proxy clients. */
export const supabaseFetch = createSupabaseRetryFetch();
