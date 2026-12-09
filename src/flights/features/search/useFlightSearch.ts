"use client";
import { useCallback, useRef, useState } from "react";
import type { FlightOffer, OnRequestAirline, SearchStreamEvent } from "@/flights/features/results/model";
import { journeyLegs, type SearchRequest } from "./model";

export interface LegState {
  /** "Outbound", "Return", "Flight 1", ... */
  label: string;
  origin: string;
  destination: string;
  date: string;
  /** Connector keys searched for this leg. */
  searched: string[];
  pending: string[];
  offers: FlightOffer[];
  failed: string[];
  onRequest: OnRequestAirline[];
  done: boolean;
}

export interface SearchState {
  request: SearchRequest;
  /** One per flight of the journey, in order. */
  legs: LegState[];
  source: string | null;
  error: string | null;
  startedAt: Date;
}

// Runs one search (every flight of the journey together) against
// /api/flights/search and folds the NDJSON stream into state as each
// airline answers.
export function useFlightSearch() {
  const [state, setState] = useState<SearchState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async (request: SearchRequest) => {
    abortRef.current?.abort();
    const abort = new AbortController();
    abortRef.current = abort;

    const journey = journeyLegs(request);
    const initial: SearchState = {
      request,
      legs: journey.map((l) => ({ ...l, searched: [], pending: [], offers: [], failed: [], onRequest: [], done: false })),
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
        if (e.type === "start") next = { ...cur, searched: e.airlines, pending: e.airlines, onRequest: e.onRequest };
        else if (e.type === "airline") next = { ...cur, pending: cur.pending.filter((a) => a !== e.airlineKey), offers: [...cur.offers, ...e.offers] };
        else if (e.type === "airline-error") next = { ...cur, pending: cur.pending.filter((a) => a !== e.airlineKey), failed: [...cur.failed, e.airlineKey] };
        else if (e.type === "on-request") next = cur.onRequest.some((a) => a.airlineKey === e.airline.airlineKey) ? cur : { ...cur, onRequest: [...cur.onRequest, e.airline] };
        else if (e.type === "done") next = { ...cur, pending: [], done: true };
        const legs = [...s.legs];
        legs[e.leg] = next;
        return { ...s, legs };
      });

    try {
      const res = await fetch("/api/flights/search", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          legs: journey.map((l, i) => ({ leg: i, origin: l.origin, destination: l.destination, date: l.date })),
          airlines: request.airlines,
        }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        setState((s) => (s ? { ...s, error: body.error ?? "Search failed. Please try again." } : s));
        return;
      }
      setState((s) => (s ? { ...s, source: res.headers.get("x-flights-source") } : s));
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
        return { ...s, legs: s.legs.map((l) => (l.done ? l : { ...l, failed: [...l.failed, ...l.pending], pending: [], done: true })) };
      });
    } catch (err) {
      if (abort.signal.aborted) return;
      console.error(err);
      setState((s) => (s ? { ...s, error: "We couldn't reach the flight search. Check your connection and try again." } : s));
    }
  }, []);

  return { state, run };
}
