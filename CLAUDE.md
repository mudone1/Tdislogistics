# TDIS

Notes for Claude Code. The WhatsApp bot is in `whatsapp-service` (Baileys, deployed on Railway by a push to `main`).

## Auction countdown (WhatsApp bot)

Code: `whatsapp-service/src/auctionCountdown.ts`, `timedSticker.ts`; wired in `whatsapp.ts`. Stickers: `whatsapp-service/assets/auction-stickers`.

Animated stickers go to one customer group 5, 4, 3, 2 and 1 minutes before an auction closes, and "ended" at closing time.

### Commands (control room only)

- `auction 6:30pm <group name>`: asks for a yes, then schedules a countdown
- `auction status`: lists the countdowns
- `auction cancel <group name>`: stops one (works while the bot is paused too)
- `auction test`: sent in the control room; all six stickers go to the owner's private chat only (the one kept from their "news" message), 4 seconds apart. The owner can also send it in that private chat

### Rules

- Times are Africa/Lagos, whatever the server uses. A time without am or pm is asked about (18:30 is clear).
- Nothing goes to customers until the person who asked replies "yes" within 5 minutes. A bare "y" belongs to the booking questions. When a payment or free reschedule is waiting too, the yes must be a reply (swipe) to the auction question.
- No group, or several, match the name: ask, never guess. An exact full name wins. TDIS's staff groups can't be chosen.
- A time already passed today is refused, never moved to tomorrow. So a closing time after midnight can only be set after midnight.
- Every send is worked out from the closing time and checked once a second. No chained timers.
- A minute sticker more than 15 seconds late is skipped. "Ended" is sent up to 30 minutes late; after that only the control room is told.
- A sticker is saved as "sending" before it goes out and is never sent twice. If the bot stopped, or WhatsApp timed out, during a send, the control room is told and it is not repeated.
- A send that clearly failed is tried once more if it is still on time, then the control room is told.
- One countdown per group. While the bot is paused nothing is sent.
- These stickers skip the group message queue (`onTime`), whose 5 to 10 second gaps would make them late.
- Send the .webp files unchanged: re-encoding can lose the animation. All six must be there and animated, or nothing can be scheduled.
- The countdown must never stop the bot: its errors are caught, and nothing else waits for it.
- The countdown only sends stickers. It must never accept, reject or judge bids.
- The schedule is in `auction-countdown.json` in `AUTH_DIR` (the Railway volume), and is kept when WhatsApp's login files are cleared.

### Tests

`cd whatsapp-service && npx vitest run src/auctionCountdown.test.ts`
