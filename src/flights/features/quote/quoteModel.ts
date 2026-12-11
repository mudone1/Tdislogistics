import { CONTACT, PRICING_CONFIG } from "@/flights/lib/config";
import type { FlightOffer, OnRequestAirline } from "@/flights/features/results/model";
import type { SearchRequest } from "@/flights/features/search/model";
import { priceTrip, pricingNotes, type PriceBreakdown } from "./pricing";

export interface PassengerDetails {
  title: string;
  name: string;
  phone: string;
  email: string;
}

export interface QuoteLeg {
  /** "Outbound", "Return", or "Flight 1", "Flight 2", ... */
  label: string;
  offer: FlightOffer;
}

/** Everything the quotation graphic shows. Built from data, never a screenshot. */
export interface Quote {
  ref: string;
  issuedAt: Date;
  validUntil: Date;
  request: SearchRequest;
  legs: QuoteLeg[];
  passenger: PassengerDetails;
  pricing: PriceBreakdown;
  contact: typeof CONTACT;
}

export function newQuoteRef(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const rand = new Uint32Array(1);
  globalThis.crypto.getRandomValues(rand);
  const suffix = (rand[0]! % 36 ** 4).toString(36).toUpperCase().padStart(4, "0");
  return `TDIS-${String(now.getFullYear()).slice(2)}${p(now.getMonth() + 1)}${p(now.getDate())}-${suffix}`;
}

export function buildQuote(
  request: SearchRequest,
  legs: QuoteLeg[],
  passenger: PassengerDetails,
  opts: { ref: string; now?: Date; validityHours?: number }
): Quote {
  const now = opts.now ?? new Date();
  return {
    ref: opts.ref,
    issuedAt: now,
    validUntil: new Date(now.getTime() + (opts.validityHours ?? PRICING_CONFIG.quoteValidityHours) * 3600 * 1000),
    request,
    legs,
    passenger,
    pricing: priceTrip(legs, request.passengers),
    contact: CONTACT,
  };
}

/** The whole search for the comparison graphic. */
export interface ComparisonLeg {
  label: string;
  origin: string;
  destination: string;
  date: string;
  offers: FlightOffer[];
  onRequest: OnRequestAirline[];
}

export interface Comparison {
  request: SearchRequest;
  legs: ComparisonLeg[];
  generatedAt: Date;
  contact: typeof CONTACT;
}

/** company: who confirms on-request child and infant fares (the brand on the image). */
export function quoteTerms(q: Pick<Quote, "validUntil" | "pricing">, company = "TDIS"): string[] {
  const hours = PRICING_CONFIG.quoteValidityHours;
  return [
    `Valid for ${hours} hours from issue. Fares are subject to availability and are not guaranteed until the ticket is issued.`,
    "Fare rules, baggage allowances and change or refund conditions are set by the airline and may change.",
    ...pricingNotes(q.pricing, company).map((n) => `* ${n}`),
    "This is a quotation, not a ticket or booking confirmation.",
  ];
}

/** Shown in bold at the end of every quotation and options graphic. */
export const FARE_CHANGE_NOTE = "Fares are subject to change at any time. Please request a new quote before you book to get the actual fare.";
