import { sendDueAlerts } from "../../src/modules/auction/alerts";

// Auction alerts ("1 minute left") must go out with nobody on the page, so
// they are checked here every 10 seconds. On an error (the tables not made
// yet, the database busy) it waits 5 minutes, so it can't flood the log or
// get in the way of bookings.
export function startAuctionAlerts() {
  let busy = false;
  let waitUntil = 0;
  setInterval(async () => {
    if (busy || Date.now() < waitUntil) return;
    busy = true;
    try {
      await sendDueAlerts();
    } catch (err) {
      waitUntil = Date.now() + 5 * 60_000;
      console.error("[auction] alert check failed, next try in 5 minutes:", err instanceof Error ? err.message.split("\n").pop() : err);
    }
    busy = false;
  }, 10_000);
  console.log("[auction] closing alerts on: checked every 10 seconds");
}
