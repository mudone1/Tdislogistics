// BOOKING PHASE: interfaces only. Nothing here is implemented in v1.
// They fix the shapes now so booking, payment and ticketing can be added
// later without changing search, results or quotations.
import type { FlightOffer } from "@/flights/features/results/model";
import type { Quote } from "@/flights/features/quote/quoteModel";

export type PassengerType = "ADULT" | "CHILD" | "INFANT";

export interface BookingPassenger {
  type: PassengerType;
  title: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string | null; // required for CHILD/INFANT
  phone?: string;
  email?: string;
}

export interface HoldResult {
  pnr: string;
  expiresAt: string;
  airlineKey: string;
}

/** First adapter: the connector service's Book-on-Hold (/internal/travel-assistant/book-hold). */
export interface BookingProvider {
  hold(offer: FlightOffer, passengers: BookingPassenger[]): Promise<HoldResult>;
  confirm(pnr: string, paymentRef: string): Promise<{ ticketNumbers: string[] }>;
  cancel(pnr: string): Promise<void>;
}

/** Planned: Paystack or Flutterwave. The quotation reference becomes the payment reference. */
export interface PaymentProvider {
  createPayment(quote: Quote, customerEmail: string): Promise<{ checkoutUrl: string; reference: string }>;
  verify(reference: string): Promise<"paid" | "pending" | "failed">;
}
