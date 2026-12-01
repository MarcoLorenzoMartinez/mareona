// Client: Hook reactivo para sincronización en vivo del partido actual/próximo
"use client";

import { useState, useEffect, useCallback, useRef, useSyncExternalStore } from "react";
import { getLiveNextFixtureUpdate } from "./live-actions";
import {
  LIVE_POLL_INTERVAL_MS,
  isKickoffTimePassed,
  shouldPollMatch,
  shouldRefreshStaleSpotlight,
} from "@/lib/sports-api/live-poll";
import { runWithNetworkTimeout } from "@/lib/pwa/network-quality";
import type { DomainMatchSummary } from "@/lib/sports-api/types";

function subscribeClock(onStoreChange: () => void): () => void {
  const intervalId = setInterval(onStoreChange, LIVE_POLL_INTERVAL_MS);
  window.addEventListener("visibilitychange", onStoreChange);
  window.addEventListener("online", onStoreChange);
  window.addEventListener("offline", onStoreChange);
  return () => {
    clearInterval(intervalId);
    window.removeEventListener("visibilitychange", onStoreChange);
    window.removeEventListener("online", onStoreChange);
    window.removeEventListener("offline", onStoreChange);
  };
}

/**
 * React hook that manages live polling for the spotlighted next fixture.
 * Prevents overlapping requests on slow stadium networks, bounds polls by timeout,
 * and exposes `isSyncStale` plus `isAwaitingFreshData` so stale cached hours never flash.
 *
 * @param initialMatch Pre-rendered match summary state from Server Component.
 * @returns Current match summary state, isLive indicator, sync staleness, and awaiting flag.
 */
export function useLiveFixturePoll(initialMatch: DomainMatchSummary | null) {
  const [match, setMatch] = useState<DomainMatchSummary | null>(initialMatch);
  const [isSyncStale, setIsSyncStale] = useState(false);
  const [verifiedScheduledId, setVerifiedScheduledId] = useState<string | null>(null);
  const isFetchingRef = useRef(false);
  const currentIdRef = useRef<string | null>(initialMatch?.externalId ?? null);
  const attemptedStaleIdsRef = useRef<Set<string>>(new Set());
  const isLive = match?.status === "live";
  const matchStatus = match?.status;
  const matchKickoffAt = match?.kickoffAt;

  const isPastKickoff = useSyncExternalStore(
    subscribeClock,
    () =>
      typeof navigator !== "undefined" &&
      navigator.onLine &&
      isKickoffTimePassed(matchStatus, matchKickoffAt),
    () => false
  );

  useEffect(() => {
    currentIdRef.current = match?.externalId ?? null;
  }, [match?.externalId]);

  const fetchUpdate = useCallback(async () => {
    if (isFetchingRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    isFetchingRef.current = true;
    try {
      const update = await runWithNetworkTimeout(() => getLiveNextFixtureUpdate(), {
        reportSlowSuccess: false,
      });
      setIsSyncStale(false);
      if (update) {
        setMatch(update);
        if (update.status === "scheduled") {
          setVerifiedScheduledId(update.externalId);
        }
      } else if (currentIdRef.current) {
        setVerifiedScheduledId(currentIdRef.current);
      }
    } catch {
      setIsSyncStale(true);
    } finally {
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    const shouldPoll = shouldPollMatch(match?.status, true, match?.kickoffAt);
    if (!shouldPoll) return;

    // Immediately fetch upon mount when in polling window to get live status without waiting
    const initialTimer = setTimeout(() => {
      void fetchUpdate();
    }, 0);

    const intervalId = setInterval(fetchUpdate, LIVE_POLL_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void fetchUpdate();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [match?.status, match?.kickoffAt, fetchUpdate]);

  useEffect(() => {
    if (!match) return;
    const isPollingActive = shouldPollMatch(match.status, true, match.kickoffAt);
    if (isPollingActive) return;

    const triggerStaleRefreshIfNeeded = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (attemptedStaleIdsRef.current.has(match.externalId)) return;
      if (!shouldRefreshStaleSpotlight(match.status, true, match.kickoffAt)) return;

      attemptedStaleIdsRef.current.add(match.externalId);
      void fetchUpdate();
    };

    const timer = setTimeout(triggerStaleRefreshIfNeeded, 0);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        triggerStaleRefreshIfNeeded();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", triggerStaleRefreshIfNeeded);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", triggerStaleRefreshIfNeeded);
    };
  }, [match, fetchUpdate]);

  const isAwaitingFreshData = Boolean(
    match && isPastKickoff && verifiedScheduledId !== match.externalId && !isSyncStale
  );

  return { match, isLive, isSyncStale, isAwaitingFreshData };
}
