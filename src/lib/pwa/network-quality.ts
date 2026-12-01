/**
 * Client-side network quality store and timeout wrapper to detect "lie-fi"
 * (browser reports online, yet stadium/congested cellular links stall or fail).
 */

export const SLOW_REQUEST_THRESHOLD_MS = 3000;
export const HEALTHY_REQUEST_THRESHOLD_MS = 1500;
export const DEGRADED_COOLDOWN_MS = 25_000;
export const POLL_TIMEOUT_MS = 10_000;
/** Consecutive slow-but-successful requests required before blaming the link. */
export const SLOW_STREAK_TO_DEGRADE = 2;
/** Slow samples further apart than this are treated as unrelated one-offs. */
export const SLOW_STREAK_WINDOW_MS = 30_000;
/** Delay before actively verifying recovery once the degraded banner is shown. */
export const RECOVERY_PROBE_DELAY_MS = 4000;
/** Browser RTT estimates below this are too noisy (VPN, radio wake-up) to act on. */
const SLOW_RTT_THRESHOLD_MS = 2500;
const PROBE_URL = "/manifest.webmanifest";
const PROBE_TIMEOUT_MS = 5000;

export interface NetworkConnectionLike {
  readonly effectiveType?: string;
  readonly rtt?: number;
  readonly saveData?: boolean;
}

export interface NetworkTimeoutOptions {
  readonly timeoutMs?: number;
  /**
   * When false, a successful but slow response is not held against the user's
   * connection. Use it for tasks whose latency is dominated by the server or
   * third-party providers; failures and timeouts are still reported.
   */
  readonly reportSlowSuccess?: boolean;
}

let degradedUntilMs = 0;
let isDegradedFlag = false;
let slowStreak = 0;
let lastSlowAtMs = 0;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Evaluates whether browser NetworkInformation indicates a severely constrained link.
 *
 * @param connection Optional `navigator.connection` object.
 * @returns True when effectiveType is 2g/slow-2g or RTT >= 2500 ms.
 */
export function isSlowNetworkConnectionInfo(
  connection?: NetworkConnectionLike | null
): boolean {
  if (!connection) return false;
  if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") {
    return true;
  }
  if (typeof connection.rtt === "number" && connection.rtt >= SLOW_RTT_THRESHOLD_MS) {
    return true;
  }
  return false;
}

/**
 * Records the latency and outcome of a network operation (polling, navigation, action)
 * to update the degraded-connectivity state.
 *
 * @param durationMs Elapsed time in milliseconds.
 * @param ok Whether the request completed without network/timeout error.
 * @param now Optional timestamp override for deterministic tests.
 */
export function reportRequestOutcome(
  durationMs: number,
  ok: boolean,
  now: number = Date.now()
): void {
  const prev = isDegradedFlag;

  if (!ok) {
    slowStreak = 0;
    degradedUntilMs = now + DEGRADED_COOLDOWN_MS;
    isDegradedFlag = true;
  } else if (durationMs >= SLOW_REQUEST_THRESHOLD_MS) {
    // A lone slow response is usually a cold start or a slow upstream, not a weak link.
    slowStreak = now - lastSlowAtMs <= SLOW_STREAK_WINDOW_MS ? slowStreak + 1 : 1;
    lastSlowAtMs = now;
    if (slowStreak >= SLOW_STREAK_TO_DEGRADE) {
      degradedUntilMs = now + DEGRADED_COOLDOWN_MS;
      isDegradedFlag = true;
    }
  } else if (durationMs <= HEALTHY_REQUEST_THRESHOLD_MS) {
    slowStreak = 0;
    degradedUntilMs = 0;
    isDegradedFlag = false;
  }

  if (degradedUntilMs > 0 && now >= degradedUntilMs) {
    degradedUntilMs = 0;
    isDegradedFlag = false;
  }

  if (prev !== isDegradedFlag) {
    emitChange();
  }
}

/**
 * Returns whether the network has recently exhibited slow or failed requests.
 *
 * @param now Optional timestamp override for deterministic tests.
 * @returns True while within the degraded-connectivity cooldown window.
 */
export function isNetworkDegraded(now: number = Date.now()): boolean {
  if (!isDegradedFlag) return false;
  if (now >= degradedUntilMs) {
    degradedUntilMs = 0;
    isDegradedFlag = false;
    emitChange();
    return false;
  }
  return true;
}

/**
 * Subscribes a listener to degraded-network state changes.
 *
 * @param listener Callback invoked when degraded state transitions.
 * @returns Unsubscribe function.
 */
export function subscribeNetworkQuality(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Resets internal network quality state (intended strictly for unit tests).
 */
export function resetNetworkQualityForTests(): void {
  degradedUntilMs = 0;
  isDegradedFlag = false;
  slowStreak = 0;
  lastSlowAtMs = 0;
  listeners.clear();
}

/**
 * Executes an async task bounded by a hard timeout and reports latency/outcome
 * to the network quality monitor.
 *
 * @param task Async operation to execute.
 * @param options Timeout in ms (defaults to POLL_TIMEOUT_MS) or an options object.
 * @returns Result of `task` if resolved before timeout.
 * @throws Error when `task` rejects or exceeds the timeout.
 */
export async function runWithNetworkTimeout<T>(
  task: () => Promise<T>,
  options: number | NetworkTimeoutOptions = {}
): Promise<T> {
  const { timeoutMs = POLL_TIMEOUT_MS, reportSlowSuccess = true }: NetworkTimeoutOptions =
    typeof options === "number" ? { timeoutMs: options } : options;
  const startedAt = Date.now();
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    const result = await Promise.race([task(), timeoutPromise]);
    const elapsed = Date.now() - startedAt;
    // Clamping below the slow threshold keeps the sample neutral: it can still
    // confirm a healthy link but never counts toward a slow streak.
    reportRequestOutcome(
      reportSlowSuccess ? elapsed : Math.min(elapsed, SLOW_REQUEST_THRESHOLD_MS - 1),
      true
    );
    return result;
  } catch (error) {
    reportRequestOutcome(Date.now() - startedAt, false);
    throw error;
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

type ProbeFetcher = () => Promise<{ readonly ok: boolean }>;

function defaultProbeFetcher(): Promise<{ readonly ok: boolean }> {
  return fetch(PROBE_URL, { method: "HEAD", cache: "no-store" });
}

/**
 * Sends a tiny same-origin request to verify whether the link has recovered,
 * so the degraded banner does not linger for the whole cooldown when no other
 * traffic is in flight.
 *
 * @param fetcher Injectable transport (defaults to a HEAD on the web manifest).
 * @throws Error when the probe fails, answers with a non-2xx status or times out.
 */
export async function probeConnectivity(
  fetcher: ProbeFetcher = defaultProbeFetcher
): Promise<void> {
  await runWithNetworkTimeout(
    async () => {
      const response = await fetcher();
      if (!response.ok) throw new Error("Connectivity probe failed");
    },
    PROBE_TIMEOUT_MS
  );
}
