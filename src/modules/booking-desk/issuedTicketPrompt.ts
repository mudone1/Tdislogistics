// What an issued ticket looks like, from the screenshots staff send:
// - United, Enugu Air, XeJet, Rano Air (one portal, different colours):
//   "Manage My Booking" with the PNR top left and right, the passenger
//   list, and a "Payment Summary" whose "Invoice" line ends with the price
//   ("231000 NGN"). A hold that isn't paid shows "Pay Now" and no invoice.
// - ValueJet, style 1: "SUCCESSFUL TRANSACTION", the PNR in large letters,
//   "ISSUANCE STATUS Issued", passengers, "TRANSACTION TOTAL NGN 262,500.00".
// - ValueJet, style 2: "Your E-ticket Receipt and Flight Itinerary" with
//   PASSENGER NAME, TICKET NUMBER, BOOKING REF (the PNR) and "Total
//   NGN542000.00" under FARE INFORMATION.
// - Air Peace, Aero, Ibom, Arik (one portal, TDIS 2026-12-23): the same page
//   as the hold, "NAME | MR | Adult | 1M33FF" over the flight, with a 13-digit
//   ticket number in a box under it once it is paid. No number: still a hold.
//   Each passenger has their own block, number and TOTAL.
export const ISSUED_PROMPT = `You are looking at a screenshot from a Nigerian airline agent portal. Decide whether it shows an ISSUED (paid) airline ticket, and read it.

Counts as ISSUED:
- A "Manage My Booking" page (United Nigeria, Enugu Air, XeJet, Rano Air) that has a "Payment Summary" with an "Invoice" line ending in a price such as "231000 NGN".
- A ValueJet "SUCCESSFUL TRANSACTION" page with "ISSUANCE STATUS Issued" and a "TRANSACTION TOTAL".
- A ValueJet "E-ticket Receipt and Flight Itinerary" with a TICKET NUMBER, a BOOKING REF and a Total under FARE INFORMATION.
- An Air Peace, Aero, Ibom Air or Arik Air "Flight Detail" page with a 13-digit ticket number (such as "7102409259208") in a box under a passenger's flight. The PNR is the last part of the passenger's blue bar ("NAME | MR | Adult | 1M33FF"). Without a ticket number it is still on hold, but read every detail on it all the same.
NOT issued: a booking still on hold (for example a page with a "Pay Now" button and no invoice), a flight search, a quote, a bank receipt, anything else.

Reply with JSON only:
{"issued": true|false, "airline": "VALUEJET" | "UNITED" | "ENUGU" | "XEJET" | "RANO" | "AIRPEACE" | "AERO" | "IBOM" | "ARIK" | null (from the logo/name on the page), "airlineCode": "the 2-character airline code printed under AIRLINE CODE, before the flight number, or between the cities in Fare Construction (P4 in 'LOS P4 ABV'; P4, N2, QI, W3, UN, VK...), or null", "pnr": "the 6-character booking reference / PNR (letters and digits), or null", "passengers": ["each passenger name as printed"], "amount": the final total price as a plain number with no commas (e.g. 231000 or 185000.01), or null, "currency": "NGN" or the currency shown, or null, "surnames": ["each passenger's SURNAME (family name) only, in capitals"], "ticketNumbers": ["each 13-digit ticket number exactly as printed; never a phone number, never a guess"], "totals": [on an Air Peace, Aero, Ibom Air or Arik Air page only, each passenger's own TOTAL as a plain number, one per passenger], "flights": [{"from": "3-letter airport code", "to": "3-letter airport code", "date": "YYYY-MM-DD", "time": "HH:MM departure, 24-hour", "class": "the single letter under Rez Class for this flight, or null", "baggageKg": the Baggage Allowance in KG as a number, or null}]}

The amount is the last/total price on the ticket: the Invoice line amount, the TRANSACTION TOTAL, or the FARE INFORMATION Total — never the fare or tax alone.`;
