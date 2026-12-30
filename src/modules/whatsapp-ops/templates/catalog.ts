// GENERATED from the bot's original wording — edit freely, but keep keys stable:
// they are stored in wa_reply_templates. Shared by whatsapp-service and the
// main app (pure, no imports). The default text is exactly what the bot said
// before templates were editable, so nothing changes until someone edits one.
//
// Not here on purpose (agreed scope): AI-written conversation replies, and
// data layouts — PNR first line with names under it, flight result lists,
// booking amount lines, balance reports.

export interface PlaceholderDef {
  name: string;
  required: boolean; // must stay in an edited template
  sample: string; // used for the preview
  description: string;
}

export interface TemplateDef {
  key: string;
  group: string;
  audience: "Customers & staff" | "Staff" | "Admin";
  label: string;
  description: string;
  placeholders: PlaceholderDef[];
  defaultText: string;
}

export const TEMPLATE_MAX_LENGTH = 4000;

export const TEMPLATES: TemplateDef[] = [
  {
    key: "doc.read_failed",
    group: "Documents & photos",
    audience: "Staff",
    label: "Photo or PDF couldn't be read (control room)",
    description:
      "Control room only: reading a photo or PDF failed for a technical reason. The chat it came from is told nothing.",
    placeholders: [
      { name: "what", required: true, sample: "picture", description: "picture or PDF" },
      { name: "group", required: true, sample: "Mike Travels", description: "the group it was sent in" },
      { name: "sender", required: false, sample: "Kingsley", description: "who sent it" },
      { name: "reason", required: false, sample: "connection timed out", description: "the technical reason" },
    ],
    defaultText:
      "⚠️ *Couldn't read a {what}*\n\nGroup: {group}\n\nFrom: {sender}\n\nPlease check it by hand. The sender was not told.\n\nReason: {reason}",
  },
  {
    key: "doc.id_unreadable",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "ID photo not clear",
    description:
      "A passport or ID was recognised but the name wasn't legible. Also used by the website chat.",
    placeholders: [],
    defaultText:
      "That ID photo isn't clear enough for me to read the name — could you upload a clearer picture?",
  },
  {
    key: "doc.ticket_unreadable",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "Ticket not clear",
    description:
      "A ticket was recognised but the names and PNR/ticket number weren't legible.",
    placeholders: [],
    defaultText:
      "I can see that's a ticket, but I couldn't confidently read the passenger name and a PNR/ticket number — could you send a clearer screenshot?",
  },
  {
    key: "doc.note_unreadable",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "Name list not clear",
    description:
      "A handwritten or typed name list was recognised but couldn't be read.",
    placeholders: [],
    defaultText:
      "I can see names written there, but I couldn't read them clearly — could you send a clearer picture?",
  },
  {
    key: "doc.pdf_open_failed",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "PDF couldn't be opened",
    description: "The PDF file itself couldn't be opened.",
    placeholders: [],
    defaultText:
      "I couldn't open that PDF — could you send a screenshot of the page instead?",
  },
  {
    key: "doc.pdf_empty",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "PDF is empty",
    description: "The PDF had no pages to read.",
    placeholders: [],
    defaultText:
      "That PDF looks empty — could you send a screenshot of the page instead?",
  },
  {
    key: "doc.photo_nothing_found",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "Nothing found in picture (X)",
    description:
      "Someone sent X on a picture and the bot found no ID, ticket or names in it.",
    placeholders: [],
    defaultText:
      "I couldn't find any passenger names on that picture. Please send a clearer screenshot of the ticket, or type the names.",
  },
  {
    key: "doc.pdf_nothing_found",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "Nothing found in PDF",
    description:
      "Someone asked the bot to read a PDF and it found no ID, ticket or names.",
    placeholders: [],
    defaultText:
      "I couldn't find an ID, a ticket or any passenger names in that PDF.",
  },
  {
    key: "payment.slip_received",
    group: "Documents & photos",
    audience: "Customers & staff",
    label: "Payment slip received",
    description:
      "Someone posted a payment slip (picture or PDF). Sent about 12 seconds after it was posted, unless a refund is mentioned.",
    placeholders: [],
    defaultText:
      "Thank you boss,\nWe'll acknowledge payment as soon as we receive it",
  },
  {
    key: "payment.confirm_one",
    group: "Documents & photos",
    audience: "Staff",
    label: "Confirm a payment",
    description: "Posted in the payment confirmation group when one payment is waiting.",
    placeholders: [
      { name: "role", required: false, sample: "OM", description: "OM for Zenith Bank, Manager for First Bank" },
      { name: "group", required: true, sample: "Don's group", description: "the group that paid" },
      { name: "amount", required: true, sample: "₦700,000", description: "the amount on the slip" },
      { name: "bank", required: true, sample: "Zenith Bank", description: "the bank paid into" },
      { name: "sender", required: false, sample: "Ade Bello", description: "who paid, from the slip" },
    ],
    defaultText:
      "Hi {role}, kindly confirm payment on *{group}*.\n\nAmount: *{amount}*\nBank: *{bank}*\nFrom: {sender}\n\nReply:\n*1* to confirm\n*2* to disregard",
  },
  {
    key: "payment.confirm_list",
    group: "Documents & photos",
    audience: "Staff",
    label: "Payments waiting to be confirmed",
    description: "Posted in the payment confirmation group when more than one payment is waiting.",
    placeholders: [
      { name: "payments", required: true, sample: "1. *Don's group*: ₦700,000, Zenith Bank", description: "the numbered payments" },
    ],
    defaultText:
      "*Payments received, not confirmed yet*\n\n{payments}\n\nReply with the number to confirm it.\nTo disregard one, reply *no* and its number, like *no 2*.",
  },
  {
    key: "general.ack",
    group: "Flight searches",
    audience: "Customers & staff",
    label: '"Copy" acknowledgement',
    description:
      "Sent straight away when a search, booking or payment message is received.",
    placeholders: [],
    defaultText: "Copy",
  },
  {
    key: "search.ack_queued",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Search queued",
    description:
      "A search arrives while another one in the same chat is still running.",
    placeholders: [],
    defaultText: "Copy — I'll search this right after the one in progress.",
  },
  {
    key: "search.too_many_queued",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Too many searches waiting",
    description: "More searches arrive in one chat than the bot will queue.",
    placeholders: [],
    defaultText:
      "I'm still working on the searches already sent here. Please send this one again in a minute.",
  },
  {
    key: "search.unreachable",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Airline sites unreachable",
    description:
      "A search failed because the airline sites couldn't be reached.",
    placeholders: [],
    defaultText:
      "Sorry, unable to reach the airline sites. Can you try again later?",
  },
  {
    key: "search.return_leg_failed",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Return flights failed",
    description: "The return half of a round trip couldn't be searched.",
    placeholders: [
      {
        name: "origin",
        required: true,
        sample: "LOS",
        description: "airport code",
      },
      {
        name: "destination",
        required: true,
        sample: "ABV",
        description: "airport code",
      },
      {
        name: "date",
        required: true,
        sample: "2026-12-24",
        description: "travel date",
      },
    ],
    defaultText:
      "Sorry, I couldn't get the return flights {origin} → {destination} on {date}. Send that route and date to try again.",
  },
  {
    key: "search.ask_return_date",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Ask for the return date",
    description: "A round trip was asked for without a return date.",
    placeholders: [
      {
        name: "destination",
        required: true,
        sample: "ABV",
        description: "airport code",
      },
      {
        name: "date",
        required: true,
        sample: "2026-12-24",
        description: "outbound date",
      },
    ],
    defaultText:
      "Got it — one-way to {destination} on {date} confirmed. What date would you like to return?",
  },
  {
    key: "search.failed",
    group: "Flight searches",
    audience: "Customers & staff",
    label: "Search failed",
    description: "The search service returned an error.",
    placeholders: [
      {
        name: "reason",
        required: true,
        sample: "timeout",
        description: "the error from the search service",
      },
    ],
    defaultText: "Search failed: {reason}",
  },
  {
    key: "search.not_configured",
    group: "Flight searches",
    audience: "Staff",
    label: "Search service not set up",
    description:
      "The search service address is missing from the configuration.",
    placeholders: [],
    defaultText:
      "The search service isn't configured yet — ask an admin to check CONNECTOR_SERVICE_URL.",
  },
  {
    key: "assistant.unreachable",
    group: "Assistant",
    audience: "Customers & staff",
    label: "Assistant unreachable",
    description: "The bot couldn't reach the main assistant.",
    placeholders: [
      {
        name: "reason",
        required: false,
        sample: "connection timed out",
        description: "the technical reason, so staff can report it",
      },
    ],
    defaultText:
      "I couldn't reach the assistant just now — mind trying again in a moment? ({reason})",
  },
  {
    key: "assistant.no_reply",
    group: "Assistant",
    audience: "Customers & staff",
    label: "Assistant gave no reply",
    description: "The assistant answered but without any text.",
    placeholders: [],
    defaultText: "Sorry, I couldn't process that just now.",
  },
  {
    key: "booking.queued",
    group: "Book on hold",
    audience: "Staff",
    label: "Booking queued",
    description:
      "A hold request is waiting behind other bookings and no wait estimate is known.",
    placeholders: [
      {
        name: "position",
        required: true,
        sample: "2",
        description: "place in the queue",
      },
    ],
    defaultText: "You are #{position} in the queue.",
  },
  {
    key: "booking.queued_wait",
    group: "Book on hold",
    audience: "Staff",
    label: "Booking queued, with wait time",
    description: "A hold request is waiting behind other bookings.",
    placeholders: [
      {
        name: "position",
        required: true,
        sample: "2",
        description: "place in the queue",
      },
      {
        name: "minutes",
        required: true,
        sample: "4",
        description: "estimated minutes to wait",
      },
    ],
    defaultText:
      "You are #{position} in the queue. Estimated wait: ~{minutes} min.",
  },
  {
    key: "booking.failed",
    group: "Book on hold",
    audience: "Staff",
    label: "Hold failed",
    description:
      "The hold couldn't be completed and the step it failed at is unknown.",
    placeholders: [
      {
        name: "reason",
        required: false,
        sample: "connection timed out",
        description: "the technical reason, so staff can report it",
      },
    ],
    defaultText:
      "⚠️ I couldn't complete that hold. Please tell Muhammed the reason for the error, and he'll fix it: \"{reason}\"",
  },
  {
    key: "booking.failed_at_step",
    group: "Book on hold",
    audience: "Staff",
    label: "Hold failed at a step",
    description: "The hold couldn't be completed at a known step.",
    placeholders: [
      {
        name: "step",
        required: true,
        sample: "Creating hold...",
        description: "the step it failed at",
      },
      {
        name: "reason",
        required: false,
        sample: "connection timed out",
        description: "the technical reason, so staff can report it",
      },
    ],
    defaultText:
      "⚠️ I couldn't complete that hold (failed during: {step}). Please tell Muhammed the reason for the error, and he'll fix it: \"{reason}\"",
  },
  {
    key: "booking.cancelled",
    group: "Book on hold",
    audience: "Staff",
    label: "Booking cancelled",
    description: "A booking was cancelled before any hold was placed.",
    placeholders: [],
    defaultText: "Booking cancelled — no hold was placed.",
  },
  {
    key: "booking.cancelled_check_hold",
    group: "Book on hold",
    audience: "Staff",
    label: "Cancelled, hold may exist",
    description:
      "A booking was cancelled but the airline may already have placed the hold.",
    placeholders: [
      {
        name: "reference",
        required: true,
        sample: "ABC123",
        description: "the hold reference",
      },
    ],
    defaultText:
      "Booking cancelled — but a hold with reference {reference} may have already been placed before the cancel took effect. Please check with an admin.",
  },
  {
    key: "booking.timeout",
    group: "Book on hold",
    audience: "Staff",
    label: "Hold taking too long",
    description: "A hold hasn't finished after the bot stops waiting for it.",
    placeholders: [],
    defaultText:
      "The hold is taking longer than expected — it may still complete. Check with an admin or try again.",
  },
  {
    key: "deposit.ask_airline_credit",
    group: "Payments & balances",
    audience: "Staff",
    label: "Which airline (credit)?",
    description:
      "Shown above the airline list when a Paystack credit screenshot is posted.",
    placeholders: [],
    defaultText: "Which airline is this credit for?",
  },
  {
    key: "deposit.ask_airline_payment",
    group: "Payments & balances",
    audience: "Staff",
    label: "Which airline (payment)?",
    description:
      "Shown above the airline list when a payment screenshot is posted.",
    placeholders: [],
    defaultText: "Which airline is this payment for?",
  },
  {
    key: "deposit.record_failed",
    group: "Payments & balances",
    audience: "Staff",
    label: "Payment not recorded",
    description: "Saving a payment failed.",
    placeholders: [],
    defaultText:
      "Something went wrong recording that payment — please try again.",
  },
  {
    key: "deposit.invalid_option",
    group: "Payments & balances",
    audience: "Staff",
    label: "Invalid airline number",
    description:
      "Someone replied with a number that isn't in the airline list.",
    placeholders: [
      {
        name: "max",
        required: true,
        sample: "5",
        description: "the highest option number",
      },
    ],
    defaultText:
      "That's not one of the options — please reply @TDISbot with a number from 1 to {max}.",
  },
  {
    key: "deposit.none_for_date",
    group: "Payments & balances",
    audience: "Staff",
    label: "No deposits for that date",
    description: "A deposit report was asked for a date with nothing recorded.",
    placeholders: [
      {
        name: "date",
        required: true,
        sample: "10/12/2026",
        description: "the report date",
      },
    ],
    defaultText: "No credited deposits recorded yet for {date} in this chat.",
  },
  {
    key: "balance.update_failed",
    group: "Payments & balances",
    audience: "Staff",
    label: "Balance update failed",
    description: "Refreshed airline balances couldn't be fetched.",
    placeholders: [],
    defaultText:
      'I couldn\'t pull the updated balances just now — mind trying "balance update" again in a moment?',
  },
  {
    key: "help.main",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Main menu",
    description:
      "The first page of /inst. The menu numbers are fixed: keep 1–4 (main) or 1–5 (booking) pointing at the same topics.",
    placeholders: [],
    defaultText:
      "*TDIS BOT — HELP CENTER*\n\nReply with the number for what you want to learn:\n\n1️⃣ Check Airline Balance\nHow to check airline balances in private chat and group chat.\n\n2️⃣ Book on Hold\nLearn how to make different types of book-on-hold requests.\n\n3️⃣ Quote Search\nHow to search flights across all airlines, or just one.\n\n4️⃣ Sales Reports\nHow to check sales reports across all airlines.\n\nReply # to exit Help.",
  },
  {
    key: "help.balance",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Check airline balance",
    description: "Help page 1.",
    placeholders: [],
    defaultText:
      '*CHECK AIRLINE BALANCE*\n\n*Private chat:* just ask directly, no @tdisbot needed —\n"balance update"\nor\n"What\'s Aero\'s balance?"\n\n*Group chat:* mention the bot —\n"@tdisbot balance update"\n\n"balance update" refreshes Enugu, United, XeJet, Rano and ValueJet and replies with all five. Naming one airline ("What\'s XeJet\'s balance?") answers just that one — works for any airline we sync, including AirPeace/Aero/Ibom/Arik.\n\nReply 0 to go back to the Help Center.\nReply # to exit Help.',
  },
  {
    key: "help.booking",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: choose type",
    description:
      "Help page 2: the booking-type menu. The menu numbers are fixed: keep 1–4 (main) or 1–5 (booking) pointing at the same topics.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — SELECT TYPE*\n\n1️⃣ Single Adult Passenger\n2️⃣ Multiple Adult Passengers\n3️⃣ Adult + Child\n4️⃣ Adult + Infant\n5️⃣ Adult + Child + Infant / Multiple Passengers\n\nReply 0 to go back to the Help Center.\nReply # to exit Help.",
  },
  {
    key: "help.booking_single_adult",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: single adult",
    description: "Booking type 1.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — Single Adult*\n\nGive the airline, route, date, and the passenger's title, full name, phone and email. One message, e.g.:\n\nEnugu\nAbuja to Lagos 25th\nMr John Doe\n08012345678\njohn@example.com\n\nIn a group chat, start with @tdisbot. In private chat, no mention needed.\n\nReply 0 to go back.\nReply # to exit Help.",
  },
  {
    key: "help.booking_multi_adult",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: multiple adults",
    description: "Booking type 2.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — Multiple Adults*\n\nSame as a single-adult request, then list the extra adults by name — one message covers the whole PNR:\n\nXeJet\nLagos to Abuja 31st\nMrs Ndubuisi Princess Sarah\n07035537740\nsesosori@yahoo.com\nplus Mr James Okafor\n\nExtra adults only need a name — they share the lead passenger's phone/email.\n\nReply 0 to go back.\nReply # to exit Help.",
  },
  {
    key: "help.booking_adult_child",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: adult + child",
    description: "Booking type 3.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — Adult + Child*\n\nBook the lead adult as usual, then add the child by name and age (or date of birth) in the same message:\n\nUnited Nigeria\nAbuja to Lagos 25th\nMrs Amaka Obi\n08012345678\namaka@example.com\nplus my daughter Amara, age 7\n\nA child needs a name and age/DOB — no separate phone or email. If it's missing, the bot will ask for it before booking.\n\nReply 0 to go back.\nReply # to exit Help.",
  },
  {
    key: "help.booking_adult_infant",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: adult + infant",
    description: "Booking type 4.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — Adult + Infant*\n\nSame idea as Adult + Child, but for an infant travelling with the adult:\n\nRano Air\nLagos to Kano 25th\nMr Tunde Bello\n08012345678\ntunde@example.com\nplus my son Emeka, age 1\n\nAn infant also needs a name and age/DOB — the bot will ask if it's missing.\n\nReply 0 to go back.\nReply # to exit Help.",
  },
  {
    key: "help.booking_multi_passenger",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Book on hold: multiple passengers",
    description: "Booking type 5.",
    placeholders: [],
    defaultText:
      "*BOOK ON HOLD — Multiple Passengers (Adult + Child + Infant)*\n\nCombine as many passengers as needed in one message — lead adult first, then everyone else with how they're travelling:\n\nValueJet\nAbuja to Lagos 25th\nMr John Doe\n08012345678\njohn@example.com\nplus Mrs Jane Doe\nplus my daughter Amara, age 7\nplus my son Emeka, age 1\n\nExtra adults need just a name; children/infants need a name and age/DOB. The bot asks for anything missing before booking.\n\nReply 0 to go back.\nReply # to exit Help.",
  },
  {
    key: "help.quote_search",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Quote search",
    description: "Help page 3.",
    placeholders: [],
    defaultText:
      '*QUOTE SEARCH*\n\n*Private chat:* just ask, no @tdisbot needed —\n"Abuja to Lagos tomorrow"\n\n*Group chat:* mention the bot —\n"@tdisbot Abuja to Lagos tomorrow"\n\nNo airline named → compares Enugu, United, XeJet, Rano and ValueJet together. Name one ("Show me XeJet ABV-LOS on the 25th") to quote just that airline. For a round trip, add a return date — "ABV to LOS 25th, returning 30th".\n\nReply 0 to go back to the Help Center.\nReply # to exit Help.',
  },
  {
    key: "help.sales_reports",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Sales reports",
    description: "Help page 4.",
    placeholders: [],
    defaultText:
      '*SALES REPORTS*\n\n*Private chat:* just ask, no @tdisbot needed —\n"How much did we make today?"\n\n*Group chat:* mention the bot —\n"@tdisbot how much did we make today?"\n\nWorks for totals ("Which airline sold the most this week?"), staff performance ("Top staff this month"), trends ("How does this week compare to last?"), and any single airline — AirPeace, Aero, Ibom, Arik, United Nigeria, XeJet, Rano Air or Enugu Air.\n\nReply 0 to go back to the Help Center.\nReply # to exit Help.',
  },
  {
    key: "help.closed",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Help closed",
    description: "Sent after # closes the Help Center.",
    placeholders: [],
    defaultText: "Help Center closed. Send /inst anytime to reopen it.",
  },
  {
    key: "help.invalid_option",
    group: "Help Center (/inst)",
    audience: "Customers & staff",
    label: "Invalid menu number",
    description:
      "A number that isn't on the current menu; the current page is shown again under it.",
    placeholders: [
      {
        name: "page",
        required: true,
        sample: "(the current Help page)",
        description: "the page being shown",
      },
    ],
    defaultText: "That's not one of the options above.\n\n{page}",
  },
  {
    "key": "quote.no_flight",
    "group": "Quotes (Q)",
    "audience": "Customers & staff",
    "label": "No flight on that date",
    "description": "A search found no flight for the route on that date.",
    "placeholders": [],
    "defaultText": "Sorry, there's no flight for this route on this date. Kindly search another date."
  },
  {
    "key": "quote.next_date",
    "group": "Quotes (Q)",
    "audience": "Customers & staff",
    "label": "Next available date",
    "description": "Added under \"No flight on that date\" when an airline gives its next flying date.",
    "placeholders": [
      {
        "name": "date",
        "required": true,
        "sample": "2027-03-05",
        "description": "the next date the airline flies"
      }
    ],
    "defaultText": "The next available flight is on {date}."
  },
  {
    "key": "quote.search_failed",
    "group": "Quotes (Q)",
    "audience": "Customers & staff",
    "label": "Search couldn't be completed",
    "description": "Every airline search failed (an outage, not \"no flight\").",
    "placeholders": [],
    "defaultText": "Sorry, I couldn't complete that search just now. Kindly try again in a moment."
  },
  {
    "key": "desk.ack",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Request received",
    "description": "First reply to B, R or open tkt.",
    "placeholders": [],
    "defaultText": "Copy"
  },
  {
    "key": "desk.not_set_up",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "No control room yet",
    "description": "B, R or open tkt sent before a control room group was set.",
    "placeholders": [],
    "defaultText": "Booking isn't set up yet — no control room group. (Admin: send \"set control room\" in that group.)"
  },
  {
    "key": "desk.control_room_set",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Control room set",
    "description": "After the admin sends \"set control room\".",
    "placeholders": [],
    "defaultText": "✅ This group is now the booking control room."
  },
  {
    "key": "desk.control_room_not_admin",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Control room: not the admin",
    "description": "Someone other than the admin tried \"set control room\".",
    "placeholders": [],
    "defaultText": "Only the admin number can set the control room."
  },
  {
    "key": "desk.missing",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Booking details missing",
    "description": "A B request lacks details (names, titles, phone, ...).",
    "placeholders": [
      {
        "name": "items",
        "required": true,
        "sample": "• Passenger title (Mr, Mrs, Ms, Dr)\n• Phone number",
        "description": "the missing details, one per line"
      }
    ],
    "defaultText": "Please send:\n{items}"
  },
  {
    "key": "desk.still_missing",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Booking details still missing",
    "description": "A reply to \"Please send\" gave none of the missing details. Said once per request.",
    "placeholders": [
      {
        "name": "items",
        "required": true,
        "sample": "• title (Mr/Mrs/Ms/Miss) for JOHN OKAFOR",
        "description": "the missing details, one per line"
      }
    ],
    "defaultText": "Still need:\n{items}"
  },
  {
    "key": "desk.ask_airline",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Airline missing",
    "description": "A B request names no airline. An airline the bot doesn't book in the answer ends the request quietly.",
    "placeholders": [],
    "defaultText": "Kindly advise airline."
  },
  {
    "key": "desk.private_caution",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Private chat request (control room)",
    "description": "Put above a request that came from a private chat with the bot. Private chats always ask the control room.",
    "placeholders": [
      {
        "name": "sender",
        "required": true,
        "sample": "+2348031234567",
        "description": "the number that wrote to the bot"
      }
    ],
    "defaultText": "⚠️ PRIVATE CHAT — this request came from a private chat with {sender}, not a customer group.\nIf we started it, pick a login. If not, reply \"disregard\"."
  },
  {
    "key": "desk.no_future_fare",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "No Future Fare seats on any day searched",
    "description": "Future Fare: no seats on the 10th day or on the days after it that were searched.",
    "placeholders": [
      {
        "name": "airline",
        "required": false,
        "sample": "Air Peace",
        "description": "the airline"
      },
      {
        "name": "route",
        "required": false,
        "sample": "ABV → LOS",
        "description": "the route"
      },
      {
        "name": "from",
        "required": false,
        "sample": "6 Jan 2027",
        "description": "the first day searched"
      },
      {
        "name": "to",
        "required": false,
        "sample": "19 Jan 2027",
        "description": "the last day searched"
      }
    ],
    "defaultText": "No {airline} Future Fare seats {route} from {from} to {to}."
  },
  {
    "key": "desk.no_flights",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "No flights for the booking",
    "description": "The airline has no flight for the booking's route and date.",
    "placeholders": [
      {
        "name": "airline",
        "required": false,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "route",
        "required": false,
        "sample": "ABV → LOS",
        "description": "the route"
      },
      {
        "name": "date",
        "required": false,
        "sample": "16 Dec 2026",
        "description": "the date"
      }
    ],
    "defaultText": "No {airline} flight scheduled for {route} on {date}."
  },
  {
    "key": "desk.time_sold_out",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Asked flight sold out",
    "description": "The flight at the asked time has no seats left; the available flights follow, with prices.",
    "placeholders": [
      {
        "name": "time",
        "required": false,
        "sample": "7:00 AM",
        "description": "the asked time"
      },
      {
        "name": "airline",
        "required": false,
        "sample": "United Nigeria",
        "description": "the airline"
      }
    ],
    "defaultText": "The {time} {airline} flight is sold out. Available:"
  },
  {
    "key": "desk.time_not_available",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Asked time not available",
    "description": "No seats on a flight at the asked time; the available flights follow, with prices.",
    "placeholders": [
      {
        "name": "time",
        "required": false,
        "sample": "7:00 AM",
        "description": "the asked time"
      },
      {
        "name": "airline",
        "required": false,
        "sample": "United Nigeria",
        "description": "the airline"
      }
    ],
    "defaultText": "No seats left on the {time} {airline} flight. Available:"
  },
  {
    "key": "desk.all_sold_out",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Every flight sold out",
    "description": "Every flight that day is sold out.",
    "placeholders": [
      {
        "name": "airline",
        "required": false,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "route",
        "required": false,
        "sample": "ABV → LOS",
        "description": "the route"
      },
      {
        "name": "date",
        "required": false,
        "sample": "16 Dec 2026",
        "description": "the date"
      }
    ],
    "defaultText": "All {airline} flights {route} on {date} are sold out."
  },
  {
    "key": "desk.usf_quote_head",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "USF quote heading",
    "description": "Control room: the first line of a Q USF quote, above one line per flight.",
    "placeholders": [{"name":"group","required":true,"sample":"Mike Travels","description":"the group the Q USF came from"},{"name":"route","required":true,"sample":"ABV → LOS","description":"the route"},{"name":"date","required":true,"sample":"Sat 20 Dec","description":"the date"}],
    "defaultText": "💼 USF quote for {group}: {route}, {date}"
  },
  {
    "key": "desk.usf_quote_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "USF quote failed",
    "description": "Control room: a Q USF quote couldn't be done.",
    "placeholders": [{"name":"group","required":true,"sample":"Mike Travels","description":"the group the Q USF came from"},{"name":"text","required":true,"sample":"ABV-LOS 20 Dec","description":"what was asked"},{"name":"error","required":true,"sample":"No United USF login is saved yet","description":"why it failed"}],
    "defaultText": "⚠️ USF quote for {group} failed ({text}): {error}"
  },
  {
    "key": "desk.usf_booked",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "USF booked on hold",
    "description": "Control room, after a B USF hold: the normal fare and the USF amount (the group's picture has no price).",
    "placeholders": [{"name":"group","required":true,"sample":"Testing group","description":"the group"},{"name":"normal","required":true,"sample":"₦95,000 per adult","description":"the fare on the normal United portal"},{"name":"usf","required":true,"sample":"₦180,000","description":"the amount on the USF hold"},{"name":"pax","required":true,"sample":"2 passengers","description":"passengers on the hold"},{"name":"pnr","required":true,"sample":"ABC123","description":"the booking reference"}],
    "defaultText": "💼 USF book on hold — {group}\nPNR {pnr} ({pax})\nSelling at {normal} on the normal portal, booked at {usf} on USF.\nKindly advise pax."
  },
  {
    "key": "desk.airpeace_signin",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Air Peace / Aero / Ibom / Arik: sign in again",
    "description": "Control room, once, when the airline's agent portal doesn't accept the bot's sign-in (a refused saved login, or a security check). That airline's quotes use the older fare source until someone saves a new login on the Airline Connector page.",
    "placeholders": [{"name":"airline","required":true,"sample":"Air Peace","description":"the airline"},{"name":"since","required":true,"sample":"9:15 PM","description":"when the bot first noticed"},{"name":"reason","required":true,"sample":"Air Peace didn't accept the saved login. The page says: \"Invalid username or password\".","description":"what the airline's page said"}],
    "defaultText": "🔐 *{airline} needs a sign-in*\nSince {since}, {airline}'s agent portal hasn't accepted the bot's sign-in, so {airline} fares are coming from the older source.\n{reason}\n\nPlease update the {airline} login on the Airline Connector page."
  },
  {
    "key": "desk.reset_reading",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reset: reading the request again",
    "description": "Control room, after \"reset\" when the latest failure was a request that couldn't be read.",
    "placeholders": [{"name":"group","required":true,"sample":"TDIS TICKETERS","description":"the group"}],
    "defaultText": "🔄 Reading the request from {group} again."
  },
  {
    "key": "desk.reset_again",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reset: trying again",
    "description": "Control room, after \"reset\": the failed booking is being done again from the start.",
    "placeholders": [{"name":"airline","required":true,"sample":"Enugu Air","description":"the airline"},{"name":"group","required":true,"sample":"Ms.Olabisi & TDIS","description":"the group"},{"name":"login","required":true,"sample":"Muhammed","description":"whose login"}],
    "defaultText": "🔄 Trying the {airline} booking for {group} again from the start ({login}'s login, fresh sign-in)."
  },
  {
    "key": "desk.reset_nothing",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reset: nothing to retry",
    "description": "Control room, after \"reset\" when no booking failed in the last 6 hours.",
    "placeholders": [],
    "defaultText": "Nothing to reset: no booking failed in the last 6 hours."
  },
  {
    "key": "desk.usf_no_promo",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Q USF: no promo",
    "description": "Group, after Q USF when every flight asked is sold out on USF (the prices still go to the control room).",
    "placeholders": [],
    "defaultText": "No promo on this route."
  },
  {
    "key": "desk.usf_no_promo_leg",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Q USF: no promo on one leg",
    "description": "Group, after a return Q USF when only one way is sold out on USF.",
    "placeholders": [{"name":"route","required":true,"sample":"LOS → ABV Sat 27 Dec","description":"the sold-out leg"}],
    "defaultText": "No promo on {route}."
  },
  {
    "key": "desk.mb_watching",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: monitoring started",
    "description": "After \"MB ...\" on a flight with no seats.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      },
      {
        "name": "names",
        "required": false,
        "sample": "Mr John Okafor",
        "description": "the passengers"
      }
    ],
    "defaultText": "👀 Monitoring {flight} for {names}.\nNo seat right now. I'll keep checking and book it on hold as soon as one opens.\n\nTo cancel, send *MB stop*."
  },
  {
    "key": "desk.mb_open_now",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: other flights open now",
    "description": "Added under \"monitoring started\" when other flights that day have seats.",
    "placeholders": [
      {
        "name": "flights",
        "required": false,
        "sample": "09:00 AM – ₦120,000",
        "description": "other flights with seats"
      }
    ],
    "defaultText": "Other flights open now:\n{flights}"
  },
  {
    "key": "desk.mb_booked",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: seat found and booked",
    "description": "First line above the amount when a monitored flight is booked.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      }
    ],
    "defaultText": "✅ Seat found: {flight}"
  },
  {
    "key": "desk.mb_short",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: not enough seats",
    "description": "Some seats opened, but fewer than the passengers. Sent once.",
    "placeholders": [
      {
        "name": "seats",
        "required": false,
        "sample": "1",
        "description": "seats open"
      },
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      },
      {
        "name": "needed",
        "required": false,
        "sample": "3",
        "description": "seats needed"
      }
    ],
    "defaultText": "{seats} seat(s) opened on {flight}, but you need {needed}. Nothing booked for them yet; I'm still monitoring."
  },
  {
    "key": "desk.mb_ended",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: flight left, no seat",
    "description": "The flight's time came with no seat.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      }
    ],
    "defaultText": "No seat opened on {flight}. Monitoring has ended."
  },
  {
    "key": "desk.mb_stopped",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: stopped",
    "description": "After \"MB stop\".",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      }
    ],
    "defaultText": "Stopped monitoring {flight}."
  },
  {
    "key": "desk.mb_booking_now",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: can't stop, booking now",
    "description": "\"MB stop\" while a seat is being booked.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      }
    ],
    "defaultText": "A seat just opened on {flight} and is being booked now."
  },
  {
    "key": "desk.mb_list",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: list",
    "description": "After \"MB list\", or \"MB stop\" with more than one.",
    "placeholders": [
      {
        "name": "list",
        "required": false,
        "sample": "1. United ABV → LOS, Thu 24 Dec, 07:00 AM · John Okafor",
        "description": "the flights being monitored"
      }
    ],
    "defaultText": "👀 Monitoring:\n{list}\n\nTo cancel one, send *MB stop* and its number."
  },
  {
    "key": "desk.mb_none",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: nothing monitored",
    "description": "\"MB list\" or \"MB stop\" with nothing monitored.",
    "placeholders": [],
    "defaultText": "No flight is being monitored here."
  },
  {
    "key": "desk.mb_already",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: already monitored",
    "description": "The same passengers on the same flight again.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      }
    ],
    "defaultText": "Already monitoring {flight} for these passengers."
  },
  {
    "key": "desk.mb_full",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: limit reached",
    "description": "Too many flights monitored at once.",
    "placeholders": [
      {
        "name": "max",
        "required": false,
        "sample": "30",
        "description": "the limit"
      }
    ],
    "defaultText": "I'm already monitoring {max} flights, which is the limit. Stop one first with *MB stop*."
  },
  {
    "key": "desk.mb_no_usf",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "MB: not for USF",
    "description": "\"MB USF ...\".",
    "placeholders": [],
    "defaultText": "MB doesn't work for USF yet."
  },
  {
    "key": "desk.mb_no_login",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "MB: no login when a seat opened",
    "description": "A seat opened but the login is no longer saved.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      },
      {
        "name": "group",
        "required": false,
        "sample": "Sunshine Travels & TDIS",
        "description": "the group"
      }
    ],
    "defaultText": "⚠️ A seat opened on {flight} for {group}, but the login picked for it is no longer saved. Please book it by hand. Monitoring has stopped."
  },
  {
    "key": "desk.mb_interrupted",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "MB: restart during a booking",
    "description": "The bot restarted while booking a monitored flight.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      },
      {
        "name": "group",
        "required": false,
        "sample": "Sunshine Travels & TDIS",
        "description": "the group"
      },
      {
        "name": "login",
        "required": false,
        "sample": "Mohammed",
        "description": "whose login"
      }
    ],
    "defaultText": "⚠️ The bot restarted while booking {flight} for {group} on {login}'s login. Please check whether it was booked. Monitoring has stopped, so it isn't booked twice."
  },
  {
    "key": "desk.mb_search_errors",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "MB: searches failing",
    "description": "The seat searches have failed for about an hour. Sent once.",
    "placeholders": [
      {
        "name": "flight",
        "required": false,
        "sample": "United ABV → LOS, Thu 24 Dec, 07:00 AM",
        "description": "the flight watched"
      },
      {
        "name": "group",
        "required": false,
        "sample": "Sunshine Travels & TDIS",
        "description": "the group"
      },
      {
        "name": "error",
        "required": false,
        "sample": "HTTP 500",
        "description": "the reason"
      }
    ],
    "defaultText": "⚠️ I can't check seats on {flight} for {group} at the moment ({error}). I'll keep trying."
  },
  {
    "key": "desk.bot_intro",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Bot intro",
    "description": "Sent in the login (Innovation) group when someone writes \"bot intro\".",
    "placeholders": [],
    "defaultText": "*TDIS BOT UPDATE: LOGINS* ✅\n\n*How it works now*\n1. At the start of a shift, the first booking asks which login to use. Reply with the number.\n2. That person's login is used for *all airlines* until the shift ends.\n3. After the bot says \"On it\", it no longer sends a message in the control room for each new booking.\n4. If that login is busy on another booking for the same airline, the bot asks for a *second account*. Reply with the number.\n5. If nobody replies, the booking continues once the first login is free.\n\n*The control room will still get*\n• Reschedule confirmation (reply Y or N)\n• Request to pick a second account\n• Login question, if the person picked has no login for that airline\n• Private chat warning (pick a login or reply *disregard*)\n• Failed bookings\n• USF price comparison\n\n*Commands (send in the control room)*\n• *change login*: pick a new login for all airlines\n• *change login United*: pick a new login for United only\n• *reset*: start a failed booking again\n\nEvery booking's itinerary and PNR still go to the group that requested it."
  },
  {
    "key": "desk.bot_how",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Bot how",
    "description": "The commands with examples, sent in the login (Innovation) group or TDIS TICKETERS when someone writes \"bot how\".",
    "placeholders": [],
    "defaultText": "*TDIS BOT COMMANDS* ✈️\n\n*1. Q = QUOTE*\nQ ABV-LOS 20 Dec\nQ United ABV-LOS 20 Dec\nQ ABV-LOS 20 Dec return 27 Dec\n\nOr reply to a customer's request with:\n• *Q*: quotes the airline in the request, or every airline if none is named\n• *Q all*: every airline and every cabin\n• *Q ValueJet*: that airline only\n• *Q 22 Dec*: same trip, new date\n\nA customer who can take any of several days gets each one:\nQ ABV-LOS today or tomorrow\nQ ABV-LOS 21st to 23rd Dec\n\n*2. B = BOOK ON HOLD*\nUnited, ValueJet, Enugu Air, XeJet, Rano Air, Air Peace, Aero, Ibom Air and Arik Air only.\n• Air Peace, Aero, Ibom and Arik: one way or return, with children and infants; not multi-city yet\n• Premium, biz or business: business class, 25kg first, then the cheapest 30kg\n• Cheapest fare too small for everyone: some booked on it, the rest on the next fare\n• *B Air Peace future fare economy LOS-ABV, Mr ...*: 10 days from today, or the next day with seats, Y only (business: J only)\n\nOne way:\nB United ABV-LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com\n\nReturn:\nB United ABV-LOS 2 Jan 7am, return 5 Jan 4pm, Mr John Okafor, 08031234567, john@example.com\n\nDifferent cabin each way:\nB ValueJet ABV-LOS 2 Jan business, return 9 Jan economy, Mr John Okafor, 08031234567, john@example.com\n\nPassengers in different cabins (booked separately):\nB United ABV-LOS 2 Jan 7am\nBusiness: Mr John Okafor\nEconomy: Mrs Ada Bello\n08031234567, john@example.com\n• For two airlines, write each one beside its cabin: *ValueJet business*, *United economy*\n• On United and Enugu Air, premium and business are the same: the bot books whichever is available, and the cheaper one if both are\n\nMulti-city: each journey on its own line\nB Enugu Air\nMr John Okafor\nQRW-LOS 26 Dec 12:35pm\nLOS-ABV 2 Jan 10:50am\n08031234567, john@example.com\n• Enugu Air: every journey on one booking, one PNR\n• Other airlines: one booking per journey\n• Up to 4 journeys\n\nChild or infant (ValueJet too): write *child*, *infant* or the age beside the name\nB ValueJet ABV-LOS 2 Jan 7am\nMrs Ada Okafor\nMiss Amina Okafor 10 years\nMaster David Okafor 1 year 2 months\nMiss Joy Okafor child\n08031234567, ada@example.com\n• The bot picks a date of birth that fits the word or the age\n• If you have the real date of birth, write it after the name, day first, and the bot uses it: *Miss Amina Okafor 12/03/2020*\n• Under 2 is an infant, 2 to 11 is a child\n• Each infant needs an adult\n\n• Reply *B* to a customer's message to book from it\n• To change a request, reply to it with only the change: *B 20 Dec 4pm*\n• Sent by mistake: reply *C* to the B request while it is still booking, and it is dropped quietly. If the booking is already made, the itinerary comes as usual\n\nExpired ticket:\n• Tag the ticket and reply *rebook* or *reinstate*\n• If staff booked it by hand, tag the ticket picture. The bot asks the cabin when the ticket doesn't show it (*rebook economy*). Not for ValueJet or Overland\n• Air Peace, Aero, Ibom, Arik and ValueJet keep the same PNR. United, Enugu Air, Rano Air and XeJet get a new PNR\n• If the price changed, the bot shows the new fare\n• If it hasn't expired, the bot says how long is left\n\nBook quietly with *copy*:\n• Reply *copy* to a customer's request in the group. It must have the passenger name, travel date and route (no date needed for *future fare*)\n• The bot says nothing in the group. It sends only the itinerary when the seat is held\n• Anything missing, or another flight time to pick, is asked in your private chat\n• *copy* on any other message does nothing\n\n*3. MB = MONITOR AND BOOK*\nFor a sold-out flight. The bot keeps checking and books on hold once a seat opens.\nMB United ABV-LOS 24 Dec 7am, Mr John Okafor, 08031234567, john@example.com\n• Or reply *MB* to the request\n• *MB list*: flights being monitored\n• *MB stop*: cancel\n\n*4. X = GET THE NAME AND PNR FROM A TICKET*\n• Reply *X* to the ticket picture\n• Or send the ticket picture or PDF with *X* as the caption\nExample reply:\nABC123\nMr. John Okafor\nID cards and passports don't need X. Just send the picture.\n\n*X DECODE = FLIGHT LINES IN PLAIN WORDS*\n• Reply *x decode* to flight lines copied from the booking system, like *1. AT 586 S 29DEC ABVCMN HS1 0650 1045*\n• The bot writes the airline, cities, dates, times, waiting time, bags and price the way a customer understands\n• Works on a picture of the flight lines too: reply to it, or send it with *x decode* as the caption\n• To show your own price, write it with the command: *x decode payable 1,200,000 1pc*\n• For adult, child and infant: *x decode adult 900,000 2pc, child 700,000 2pc, infant 90,000 1pc*. The bot adds up the total\n\n*5. R = RESCHEDULE*\nReply to the ticket with the new date, time or route, or write it as the ticket picture's caption:\nR 20 Dec\nR JOS-ABV 20 Dec 12:20pm\nEvery airline except ValueJet (done by staff). Same class; if it is full, the next cheapest one above it.\n• Air Peace, Aero, Ibom, Arik: economy stays economy and business stays business. If that cabin is full, the bot says so\n• An amount to pay: the bot sends the payment summary and stops. It never pays\n• Nothing to pay: the control room confirms with *Y* first\n\n*6. OPEN TICKET (ValueJet only)*\nopen tkt ABC123\nOr reply *open tkt* to the ticket picture.\n\n*7. UNITED USF*\nQ USF ABV-LOS 20 Dec\nB USF ABV-LOS 2 Jan 7am, Mr John Okafor, 08031234567, john@example.com\nUSF prices go to the control room only.\n\n*8. CONTROL ROOM*\n• *1, 2, 3...*: pick a login\n• *change login*: new login for all airlines\n• *change login United*: new login for United only\n• *reset*: start a failed booking again (within 6 hours)\n• *disregard*: ignore a private chat request\n• *Y* or *N*: accept or refuse a reschedule when asked\n• *daily report 21 Dec*: Air Peace, Aero, Ibom, Arik sales to the Daily Report tab\n\n*9. LOGIN GROUP*\n• *sign out*: send this when your shift ends\n\n*10. D = DELETE*\nReply *D* to a message the bot sent, and it is deleted for everyone.\n\n*11. DRAFT = AIRLINE EMAIL*\nWorks in TDIS TICKETERS and the control room only.\nReply to the ticket, or write it as the ticket picture's caption:\ndraft reschedule 25 Dec 3pm\ndraft refund\ndraft void\ndraft suspend\ndraft open\n• Airline cancelled or changed the flight: add *disrupted*, for example *draft disrupted refund* or *draft disrupted reschedule 25 Dec*\n• No ticket to reply to: write the airline, PNR and passenger name too, and the route for a reschedule\n• The bot sends the subject, the email and each address on its own, ready to copy. It doesn't send the email. You send it yourself\n• Anything missing, the bot says what it needs. Send the draft request again with everything in it\n\n*Picking a flight*\nReply with the number, or the time written any way: 7:30am, 7.30, 730\n\nStart the message with the command. Capital or small letters both work."
  },
  {
    "key": "desk.login_group_set",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Login group set",
    "description": "Reply in the group after \"set login group\": when staff sign out here, the control room is asked who it was and their logins are used until the shift ends.",
    "placeholders": [],
    "defaultText": "✅ Login group set. When someone posts \"sign out\" here, the control room is asked who it was, and their airline logins are used for bookings until the end of the shift."
  },
  {
    "key": "desk.no_return_flights",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "No return flights",
    "description": "The airline has no return flight for the booking.",
    "placeholders": [
      {
        "name": "airline",
        "required": false,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "route",
        "required": false,
        "sample": "LOS → ABV",
        "description": "the return route"
      },
      {
        "name": "date",
        "required": false,
        "sample": "20 Dec 2026",
        "description": "the return date"
      }
    ],
    "defaultText": "No {airline} return flights {route} on {date}."
  },
  {
    "key": "desk.choose_login",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Which login (control room)",
    "description": "Asked in the control room when several airline logins are saved.",
    "placeholders": [
      {
        "name": "logins",
        "required": true,
        "sample": "1. Muhammed\n2. Aisha",
        "description": "the numbered logins"
      }
    ],
    "defaultText": "Which login should I use?\n{logins}\n\nReply with the number."
  },
  {
    "key": "desk.cabin_short",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Not enough seats in the cabin",
    "description": "The asked cabin can't seat everyone; nothing booked.",
    "placeholders": [
      {
        "name": "head",
        "required": true,
        "sample": "Only 2 passengers available on economy on this flight.",
        "description": "how many seats are left"
      },
      {
        "name": "not_booked",
        "required": false,
        "sample": "\nNot booked yet: ADA OBI.",
        "description": "passengers still to book, if any"
      }
    ],
    "defaultText": "{head}{not_booked}\nKindly readjust the booking: resend it with how many passengers to book on economy and how many on premium or business."
  },
  {
    "key": "desk.cabin_offer",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Asked class sold out: offer the next",
    "description": "The asked class has no seats on the picked flight; asks the group whether to book the next class.",
    "placeholders": [
      {
        "name": "asked",
        "required": true,
        "sample": "economy",
        "description": "the class asked for"
      },
      {
        "name": "time",
        "required": true,
        "sample": "7:10pm",
        "description": "the flight time"
      },
      {
        "name": "offer",
        "required": true,
        "sample": "Premium",
        "description": "the class that has seats"
      },
      {
        "name": "price",
        "required": true,
        "sample": "₦140,000",
        "description": "its fare"
      }
    ],
    "defaultText": "No {asked} seats on the {time} flight.\n1. Book {offer} at {price}\n2. Disregard"
  },
  {
    "key": "desk.leg_offer",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Round trip: one leg sold out",
    "description": "One leg of a round trip has no seats in the asked class; offers to book only the other leg.",
    "placeholders": [
      {
        "name": "sold_leg",
        "required": true,
        "sample": "The return LOS → ABV on Fri 19 Dec",
        "description": "the leg with no seats"
      },
      {
        "name": "asked",
        "required": true,
        "sample": "economy",
        "description": "the class asked for"
      },
      {
        "name": "keep",
        "required": true,
        "sample": "the outbound: ABV → LOS, Tue 16 Dec, 7:10 PM",
        "description": "the leg that has seats"
      }
    ],
    "defaultText": "{sold_leg} is sold out in {asked}.\n1. Book only {keep}\n2. Disregard"
  },
  {
    "key": "desk.instant_payment",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Instant payment only (group)",
    "description": "The airline won't hold this flight (too close to departure); told to the group.",
    "placeholders": [],
    "defaultText": "Only instant payment is available for this flight."
  },
  {
    "key": "desk.instant_payment_amount",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Instant payment only, with the amount (group)",
    "description": "The airline only sells this flight; the group sees the amount while the control room decides whether the bot buys it.",
    "placeholders": [
      {
        "name": "amount",
        "required": true,
        "sample": "₦160,000",
        "description": "what the airline asks"
      }
    ],
    "defaultText": "Only instant payment is available for this ticket.\nAmount: {amount}"
  },
  {
    "key": "desk.instant_payment_room",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Instant payment only (control room)",
    "description": "The airline won't hold this flight; the control room books it by hand.",
    "placeholders": [
      {
        "name": "summary",
        "required": true,
        "sample": "📋 United booking request — Partners\nABV → LOS · Tue 16 Dec · 7:10pm\nMr John Okafor",
        "description": "the booking details"
      },
      {
        "name": "login",
        "required": true,
        "sample": "Florence",
        "description": "whose login was used"
      }
    ],
    "defaultText": "{summary}\nLogin: {login}\n\n⚠️ Only instant payment available, kindly book manually."
  },
  {
    "key": "desk.several_bookings",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "One message, several bookings",
    "description": "The passengers are in different cabins, so each cabin is a booking of its own.",
    "placeholders": [
      { "name": "count", "required": false, "sample": "2", "description": "how many bookings" },
      { "name": "bookings", "required": true, "sample": "1. Business class: Miss Dorcas Fapson\n\n2. Economy: Miss Olushola Ijanusi", "description": "each cabin with its passengers" }
    ],
    "defaultText": "This is {count} bookings:\n\n{bookings}\n\nI will do them one after the other. No need to send them again."
  },
  {
    "key": "desk.multi_city_stopped",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Multi-city not booked",
    "description": "A multi-city request booked as one booking: one journey can't be booked, so none are.",
    "placeholders": [{ "name": "airline", "required": false, "sample": "Enugu Air", "description": "the airline" }],
    "defaultText": "None of the journeys were booked: {airline} books them together on one booking. Kindly send B again with the journeys to book."
  },
  {
    "key": "desk.split",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Booking in two parts",
    "description": "The cheapest fare can't seat everyone, so it books some first.",
    "placeholders": [
      {
        "name": "count",
        "required": true,
        "sample": "2",
        "description": "how many are booked first"
      },
      {
        "name": "passengers",
        "required": false,
        "sample": "passengers",
        "description": "\"passenger\" or \"passengers\""
      }
    ],
    "defaultText": "Only {count} {passengers} available on the cheapest fare, booking the {count} first."
  },
  {
    "key": "desk.rebook_need_pnr",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: PNR needed",
    "description": "\"rebook\" on a ticket picture whose PNR couldn't be read.",
    "placeholders": [],
    "defaultText": "I couldn't read the PNR on that ticket. Tag the message with the PNR and reply \"rebook\"."
  },
  {
    "key": "desk.rebook_still_valid",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: ticket still valid",
    "description": "\"rebook\" on a ticket whose time limit hasn't passed.",
    "placeholders": [
      {
        "name": "time",
        "required": true,
        "sample": "Sat 26 Dec, 4:14 PM",
        "description": "the ticket time limit"
      },
      {
        "name": "left",
        "required": true,
        "sample": "25 minutes",
        "description": "how long is left"
      }
    ],
    "defaultText": "Ticket still valid till {time} ({left} left)"
  },
  {
    "key": "desk.rebook_not_found",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: not one of the bot's bookings",
    "description": "\"rebook\" on a PNR the bot didn't book.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      }
    ],
    "defaultText": "I can't find {pnr} among the bookings I made. If the PNR is right, reply *B* to the customer's request to book it again."
  },
  {
    "key": "desk.rebook_need_picture",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: ticket picture needed",
    "description": "\"rebook\" on a PNR the bot didn't book, tagged without its ticket picture.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      }
    ],
    "defaultText": "I didn't book {pnr} myself. Tag the ticket picture and reply *rebook* so I can see the airline and flight."
  },
  {
    "key": "desk.rebook_which_cabin",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: which cabin",
    "description": "\"rebook\" on a ticket staff booked by hand, when it doesn't show the cabin.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      }
    ],
    "defaultText": "Which cabin is {pnr}? Tag the ticket again and reply *rebook economy*, *rebook premium* or *rebook business*."
  },
  {
    "key": "desk.rebook_need_details",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: details missing on the PNR",
    "description": "\"rebook\" on a ticket staff booked by hand, when the PNR doesn't show everything.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      },
      {
        "name": "items",
        "required": true,
        "sample": "• phone number",
        "description": "what is missing"
      }
    ],
    "defaultText": "I opened {pnr} but couldn't find:\n{items}\n\nReply *B* to the customer's request with these details to book it again."
  },
  {
    "key": "desk.rebook_cant",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rebook: can't be rebooked",
    "description": "\"rebook\" on a ticket that is issued, has left, or is being rebooked already.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      },
      {
        "name": "reason",
        "required": true,
        "sample": "it is already issued",
        "description": "why not"
      }
    ],
    "defaultText": "{pnr} wasn't rebooked: {reason}."
  },
  {
    "key": "desk.rebook_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Rebook failed",
    "description": "Control room: the saved booking couldn't be looked up.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "1ABCD2",
        "description": "the booking reference"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "error",
        "required": true,
        "sample": "website not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ Rebook {pnr} for {group} failed: {error}"
  },
  {
    "key": "desk.open_need_pnr",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Open ticket: PNR needed",
    "description": "\"open tkt\" sent without a PNR.",
    "placeholders": [],
    "defaultText": "Please send the PNR, e.g. \"open tkt ABC123\", or reply \"open tkt\" to the ticket."
  },
  {
    "key": "desk.opened",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Ticket opened",
    "description": "Caption after a ValueJet open ticket.",
    "placeholders": [],
    "defaultText": "Ticket opened as requested"
  },
  {
    "key": "desk.r_no_pnr",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: no PNR found",
    "description": "R replied to a message with no PNR on it.",
    "placeholders": [],
    "defaultText": "Reply \"R\" to the ticket with the new date, e.g. \"R ABV-LOS 20th Dec 2pm\". I couldn't find the PNR on that message."
  },
  {
    "key": "desk.r_which_airline",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: which airline",
    "description": "The PNR was found but not the airline.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "AGQMC8",
        "description": "the PNR"
      }
    ],
    "defaultText": "Which airline is {pnr} on? Reply \"R\" to the ticket picture, or add the airline, e.g. \"R United 20th Dec 2pm\"."
  },
  {
    "key": "desk.r_needs_ticket",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: send the ticket",
    "description": "R in a private chat with no ticket picture before it.",
    "placeholders": [],
    "defaultText": "To reschedule, reply R to the ticket picture, e.g. \"R Wednesday 4pm\"."
  },
  {
    "key": "desk.r_no_economy",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: no economy seat",
    "description": "R on a economy ticket and no economy seat is left on the flight (Air Peace, Aero, Ibom, Arik).",
    "placeholders": [
      {
        "name": "flight",
        "required": true,
        "sample": "ABV-LOS, 24 December, 12:05",
        "description": "the flight asked for"
      }
    ],
    "defaultText": "No economy seat available on {flight}.\n\nKindly advise another date or time."
  },
  {
    "key": "desk.r_no_business",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: no business class seat",
    "description": "R on a business class ticket and no business class seat is left on the flight (Air Peace, Aero, Ibom, Arik).",
    "placeholders": [
      {
        "name": "flight",
        "required": true,
        "sample": "ABV-LOS, 24 December, 12:05",
        "description": "the flight asked for"
      }
    ],
    "defaultText": "No business class seat available on {flight}.\n\nKindly advise another date or time."
  },
  {
    "key": "desk.r_times_footer",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Pick a flight",
    "description": "Under a list of flights to choose from (bookings and reschedules).",
    "placeholders": [],
    "defaultText": "Reply with the number or the time."
  },
  {
    "key": "desk.which_flight",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Which of these flights?",
    "description": "The time replied fits more than one flight in the list, so the bot asks instead of guessing.",
    "placeholders": [
      {
        "name": "flights",
        "required": true,
        "sample": "2. 07:10 AM\n3. 07:45 AM",
        "description": "the flights it could be"
      }
    ],
    "defaultText": "Which one?\n{flights}\n\nReply with the full time, e.g. 7:30am."
  },
  {
    "key": "desk.quote_caption",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule price",
    "description": "Caption on the payment page picture.",
    "placeholders": [],
    "defaultText": "Kindly advise issuance"
  },
  {
    "key": "desk.rescheduled",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Rescheduled",
    "description": "Caption after a free change is done.",
    "placeholders": [],
    "defaultText": "Ticket rescheduled as requested"
  },
  {
    "key": "desk.r_checked_in",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule: already checked in",
    "description": "To the group: the ticket can't be rescheduled because the passenger has checked in (Air Peace, Arik, Aero, Ibom).",
    "placeholders": [],
    "defaultText": "Kindly offload ticket boss, as the pax has already checked in"
  },
  {
    "key": "desk.free_change",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Free change (control room)",
    "description": "Asks the control room to confirm a change with nothing to pay.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "flight",
        "required": true,
        "sample": "ABV-LOS, 20 December, 19:30",
        "description": "the new flight"
      }
    ],
    "defaultText": "*Free change* — {airline}, {group}\n{flight}\n\nKindly confirm:\n*Y* to proceed\n*N* to cancel"
  },
  {
    "key": "desk.free_on_it",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Free change: Y",
    "description": "Control room answered Y.",
    "placeholders": [],
    "defaultText": "On it"
  },
  {
    "key": "desk.free_aborted",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Free change: N",
    "description": "Control room answered N.",
    "placeholders": [],
    "defaultText": "Aborted"
  },
  {
    "key": "desk.mail_heading",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reschedule by mail (control room)",
    "description": "Heading before the mail when the change must be emailed.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "Enugu Air",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      }
    ],
    "defaultText": "📧 *Kindly send mail to reschedule* — {airline}, {group}"
  },
  {
    "key": "desk.mail",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reschedule mail",
    "description": "The mail itself, ready to copy.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "AGQMC8",
        "description": "the PNR"
      },
      {
        "name": "surnames",
        "required": true,
        "sample": "SARUMI\nOBI",
        "description": "every passenger's surname, one per line"
      },
      {
        "name": "route",
        "required": true,
        "sample": "ABV-LOS",
        "description": "the route"
      },
      {
        "name": "date_time",
        "required": true,
        "sample": "16 Dec 2026\n09:00",
        "description": "the date, and the time on the next line"
      }
    ],
    "defaultText": "Kindly reschedule tickets,\n\n{pnr}\n{surnames}\n\n{route}\n{date_time}\n\nBest regards"
  },
  {
    "key": "desk.mail_sending",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Customers & staff",
    "label": "Reschedule by mail (group)",
    "description": "Told to the group when the change goes by mail.",
    "placeholders": [],
    "defaultText": "Sending mail"
  },
  {
    key: "alerts.wrapper",
    group: "Admin alerts",
    audience: "Admin",
    label: "Alert heading",
    description: "Wraps every alert sent to the admin chat.",
    placeholders: [
      {
        name: "message",
        required: true,
        sample: "The flight search service is answering again.",
        description: "the alert itself",
      },
    ],
    defaultText: "⚠️ TDIS bot alert\n{message}",
  },
  {
    key: "alerts.connector_down",
    group: "Admin alerts",
    audience: "Admin",
    label: "Search service down",
    description: "The flight search service hasn't answered for 3+ minutes.",
    placeholders: [],
    defaultText:
      "The flight search service is not responding (3+ minutes). Searches will fail until it is back.",
  },
  {
    key: "alerts.connector_back",
    group: "Admin alerts",
    audience: "Admin",
    label: "Search service back",
    description: "The flight search service answers again.",
    placeholders: [],
    defaultText: "The flight search service is answering again.",
  },
  {
    key: "alerts.connector_restarted",
    group: "Admin alerts",
    audience: "Admin",
    label: "Search service restarted",
    description: "The flight search service restarted.",
    placeholders: [
      {
        name: "time",
        required: true,
        sample: "11/12/2026, 08:15:00",
        description: "Lagos time of the restart",
      },
    ],
    defaultText:
      "The flight search service restarted at {time} (a crash, or a new deploy). Searches running at that moment failed.",
  },
  {
    key: "alerts.memory_high",
    group: "Admin alerts",
    audience: "Admin",
    label: "Search service memory high",
    description: "The flight search service is close to its memory limit.",
    placeholders: [
      {
        name: "used",
        required: true,
        sample: "1.85",
        description: "GB in use",
      },
      {
        name: "limit",
        required: true,
        sample: "2.00",
        description: "GB available",
      },
    ],
    defaultText:
      "The flight search service is using {used} of {limit} GB memory. New searches are being held back until memory frees up.",
  },
  {
    key: "alerts.queue_long",
    group: "Admin alerts",
    audience: "Admin",
    label: "Searches queuing",
    description: "Many airline searches are waiting.",
    placeholders: [
      {
        name: "waiting",
        required: true,
        sample: "12",
        description: "searches waiting",
      },
      {
        name: "running",
        required: true,
        sample: "3",
        description: "searches running",
      },
    ],
    defaultText:
      "{waiting} airline searches are queuing ({running} running). Replies are slower than usual; more memory would let more run at once.",
  },
  {
    key: "alerts.first_contact",
    group: "Admin alerts",
    audience: "Admin",
    label: "Alerts on (first message)",
    description: "The admin's first private message to the bot.",
    placeholders: [],
    defaultText:
      "✅ Alerts are on — this is your test alert. You'll get a message here if the flight search service restarts, stops answering, runs low on memory or has searches queuing.",
  },
  {
    key: "alerts.on",
    group: "Admin alerts",
    audience: "Admin",
    label: "Alerts on",
    description: 'The admin sent "alerts on".',
    placeholders: [],
    defaultText:
      "✅ Alerts are on. You'll get a message here if the flight search service restarts, stops answering, runs low on memory or has searches queuing.",
  },
  {
    key: "alerts.not_set_up",
    group: "Admin alerts",
    audience: "Admin",
    label: "Alerts not set up",
    description: '"alerts on" was sent but alerts aren\'t configured.',
    placeholders: [],
    defaultText: "Alerts aren't set up on this bot.",
  },
  {
    key: "alerts.not_admin",
    group: "Admin alerts",
    audience: "Admin",
    label: "Not the admin number",
    description: 'Someone other than the admin sent "alerts on".',
    placeholders: [],
    defaultText: "Sorry, only the admin number can turn alerts on.",
  },
  {
    "key": "desk.read_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Couldn't read request",
    "description": "Control room: a B request couldn't be read.",
    "placeholders": [
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ Couldn't read the booking request from {group}: {error}"
  },
  {
    "key": "desk.search_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Search failed",
    "description": "Control room: the flight search for a B request failed.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ {airline} search failed for the request from {group}: {error}"
  },
  {
    "key": "desk.logins_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Couldn't load logins",
    "description": "Control room: staff logins couldn't be loaded.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ Couldn't load staff logins for {airline}: {error}"
  },
  {
    "key": "desk.no_logins",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "No login saved",
    "description": "Control room: nobody has a login for this airline.",
    "placeholders": [
      {
        "name": "summary",
        "required": true,
        "sample": "United, ABV-LOS 20 Dec, 1 adult",
        "description": "the booking request"
      },
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      }
    ],
    "defaultText": "{summary}\n\n❌ Nobody has a {airline} login saved. Add one in Airline Connector, then reply B to the request in {group}."
  },
  {
    "key": "desk.no_login_picked",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "No login picked",
    "description": "Control room: cancelled after the reminders, no login picked.",
    "placeholders": [
      {
        "name": "summary",
        "required": true,
        "sample": "United, ABV-LOS 20 Dec, 1 adult",
        "description": "the booking request"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      }
    ],
    "defaultText": "❌ Booking cancelled — no login picked.\n{summary}\n\nReply B to the request in {group} to start it again."
  },
  {
    "key": "desk.seats_changed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Seats changed",
    "description": "Control room: seats changed between the two parts of a split booking.",
    "placeholders": [
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      }
    ],
    "defaultText": "❌ Seats changed while booking for {group} — please check and book the rest by hand."
  },
  {
    "key": "desk.booking_not_started",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Booking didn't start",
    "description": "Control room: the booking couldn't be started.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ {airline} booking for {group} didn't start: {error}"
  },
  {
    "key": "desk.booking_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Booking failed",
    "description": "Control room: the airline booking failed.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "login",
        "required": true,
        "sample": "Muhammed",
        "description": "whose airline login was used"
      },
      {
        "name": "reason",
        "required": true,
        "sample": "seats sold out",
        "description": "why it failed"
      }
    ],
    "defaultText": "❌ {airline} booking for {group} failed ({login}'s login): {reason}"
  },
  {
    "key": "desk.insurance_stuck",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Insurance couldn't be removed",
    "description": "Control room: the bot stopped because travel insurance stayed on the booking. Nothing was booked and the session was closed.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "login",
        "required": true,
        "sample": "Muhammed",
        "description": "whose airline login was used"
      }
    ],
    "defaultText": "❌ {airline} booking for {group} stopped ({login}'s login): travel insurance could not be removed, so nothing was booked and the session was closed. Please send the B request again."
  },
  {
    "key": "desk.booking_slow",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Booking taking too long",
    "description": "Control room: a booking is taking too long.",
    "placeholders": [
      {
        "name": "airline",
        "required": true,
        "sample": "United Nigeria",
        "description": "the airline"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "job",
        "required": true,
        "sample": "cmx123",
        "description": "the job number"
      }
    ],
    "defaultText": "⚠️ {airline} booking for {group} is taking too long — check job {job}."
  },
  {
    "key": "desk.reschedule_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Reschedule failed",
    "description": "Control room: an R reschedule failed.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "AGXVH9",
        "description": "the booking reference"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "login",
        "required": true,
        "sample": "Muhammed",
        "description": "whose airline login was used"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ Reschedule {pnr} for {group} failed ({login}'s login): {error}"
  },
  {
    "key": "desk.open_failed",
    "group": "Booking desk (B, R, open tkt)",
    "audience": "Staff",
    "label": "Open ticket failed",
    "description": "Control room: a ValueJet open ticket failed.",
    "placeholders": [
      {
        "name": "pnr",
        "required": true,
        "sample": "AGXVH9",
        "description": "the booking reference"
      },
      {
        "name": "group",
        "required": true,
        "sample": "TDIS Abuja",
        "description": "the group that asked"
      },
      {
        "name": "login",
        "required": true,
        "sample": "Muhammed",
        "description": "whose airline login was used"
      },
      {
        "name": "error",
        "required": true,
        "sample": "portal not reachable",
        "description": "what went wrong"
      }
    ],
    "defaultText": "❌ ValueJet open ticket {pnr} for {group} failed ({login}'s login): {error}"
  },
];

export type TemplateKey = (typeof TEMPLATES)[number]["key"];
export const TEMPLATE_BY_KEY: Record<string, TemplateDef> = Object.fromEntries(
  TEMPLATES.map((t) => [t.key, t]),
);

const TOKEN = /\{([a-z_]+)\}/g;

// Fills {name} placeholders. Unknown names are left as written.
export function fillTemplate(
  text: string,
  vars: Record<string, string | number | null | undefined> = {},
): string {
  return text.replace(TOKEN, (whole, name: string) =>
    vars[name] != null ? String(vars[name]) : whole,
  );
}

// Problems with an edited text, in plain words; empty = fine to save.
export function validateTemplate(def: TemplateDef, text: string): string[] {
  const problems: string[] = [];
  if (!text.trim()) problems.push("The message can't be empty.");
  if (text.length > TEMPLATE_MAX_LENGTH)
    problems.push(
      `Keep it under ${TEMPLATE_MAX_LENGTH} characters (now ${text.length}).`,
    );
  const allowed = new Set(def.placeholders.map((p) => p.name));
  const used = new Set([...text.matchAll(TOKEN)].map((m) => m[1]));
  for (const name of used)
    if (!allowed.has(name))
      problems.push(
        `{${name}} isn't available here.` +
          (allowed.size
            ? ` Use ${[...allowed].map((n) => `{${n}}`).join(", ")}.`
            : " This message has no placeholders."),
      );
  for (const p of def.placeholders)
    if (p.required && !used.has(p.name))
      problems.push(`Keep {${p.name}} (${p.description}).`);
  return problems;
}

// The text to send: the saved override when it is still valid, otherwise the default.
export function resolveTemplate(
  key: string,
  overrides: ReadonlyMap<string, string>,
  vars?: Record<string, string | number | null | undefined>,
): string {
  const def = TEMPLATE_BY_KEY[key];
  if (!def) throw new Error(`Unknown reply template: ${key}`);
  const custom = overrides.get(key);
  const text =
    custom != null && validateTemplate(def, custom).length === 0
      ? custom
      : def.defaultText;
  return fillTemplate(text, vars);
}
