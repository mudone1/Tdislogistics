"use client";
import { useCallback, useRef, useState } from "react";
import type { FlightOffer, LegKey, OnRequestAirline, SearchStreamEvent } from "@/skyline/features/results/model";
import type { SearchRequest } from "./model";

export interface LegState {
  origin: string;
  destination: string;
  date: string;
  pending: string[];
  offers: FlightOffer[];
  failed: string[];
  onRequest: OnRequestAirline[];
  done: boolean;
}

export interface SearchState {
  request: SearchRequest;
  legs: Partial<Record<LegKey, LegState>>;
  source: string | null;
  error: string | null;
  startedAt: Date;
}

// Runs one search (one or two legs) against /api/skyline/search and folds the
// NDJSON stream into state as each airline answers.
export function useFlightSearch() {
  const [state, setState] = useState<SearchState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async (request: SearchRequest) => {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    const legs: { leg: LegKey; origin: string; destination: string; date: string }[] = [
      { leg: "out", origin: request.origin!, destination: request.destination!, date: request.departDate! },
    ];
    if (request.tripType === "ROUND_TRIP" && request.returnDate) {
      legs.push({ leg: "ret", origin: request.destination!, destination: request.origin!, date: request.returnDate });
    }
    const initial: SearchState = {
      request,
      legs: Object.fromEntries(legs.map((l) => [l.leg, { ...l, pending: [], offers: [], failed: [], onRequest: [], done: false }])),
      source: null,
      error: null,
      startedAt: new Date(),
    };
    setState(initial);

    const apply = (e: SearchStreamEvent) =>
      setState((s) => {
        if (!s || abort.signal.aborted) return s;
        if (e.type === "error") return { ...s, error: e.message };
        const cur = s.legs[e.leg];
        if (!cur) return s;
        let next: LegState = cur;
        if (e.type === "start") next = { ...cur, pending: e.airlines, onRequest: e.onRequest };
        else if (e.type === "airline") next = { ...cur, pending: cur.pending.filter((a) => a !== e.airlineKey), offers: [...cur.offers, ...e.offers] };
        else if (e.type === "airline-error") next = { ...cur, pending: cur.pending.filter((a) => a !== e.airlineKey), failed: [...cur.failed, e.airlineKey] };
        else if (e.type === "done") next = { ...cur, pending: [], done: true };
        return { ...s, legs: { ...s.legs, [e.leg]: next } };
      });

    try {
      const res = await fetch("/api/skyline/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ legs }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        setState((s) => (s ? { ...s, error: body.error ?? "Search failed. Please try again." } : s));
        return;
      }
      setState((s) => (s ? { ...s, source: res.headers.get("x-skyline-source") } : s));
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (line) apply(JSON.parse(line) as SearchStreamEvent);
        }
      }
      // A stream that ended early leaves airlines pending: mark them failed.
      setState((s) => {
        if (!s || abort.signal.aborted) return s;
        const legsDone = Object.fromEntries(
          Object.entries(s.legs).map(([k, l]) => [k, l!.done ? l : { ...l!, failed: [...l!.failed, ...l!.pending], pending: [], done: true }])
        );
        return { ...s, legs: legsDone };
      });
    } catch (err) {
      if (abort.signal.aborted) return;
      console.error(err);
      setState((s) => (s ? { ...s, error: "We couldn't reach the flight search. Check your connection and try again." } : s));
    }
  }, []);

  return { state, run };
}
