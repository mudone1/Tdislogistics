import {
  bookVarsPlatformOnHold,
  type BookOnHoldCredentials,
  type BookOnHoldRequest,
  type BookOnHoldResult,
  type OnBookingStage,
} from "../vars-platform/VarsBookOnHold";

const LOGIN_URL = "https://booking.xejet.com/VARS/public/CustomerPanels/AgentLoginBS.aspx";
// The agent's own booking page (Dashboard → Booking), as Enugu Air and United
// use. The CustomerPanels page this used to open books as a member of the
// public: AAQZGC and AAQZGV (21-22 Dec 2026) were real holds but under no
// TDIS agent login, so staff couldn't find or issue them. Checked live
// 22 Dec 2026: same search form, signed in as the agent.
const REQUIREMENTS_URL = "https://booking.xejet.com/VARS/Public/b/agentSearch.aspx";
// Not independently confirmed — inferred from the same CustomerPanels path
// pattern. Verify against a real run before relying on this for PNR
// verification.
const MMB_URL = "https://booking.xejet.com/VARS/public/CustomerPanels/MmbLoginBS.aspx";

// UNVERIFIED beyond login: the login DOM (#txtSineCode/#txtPassword/#btnOk)
// is confirmed identical to Enugu Air's (see XeJetConnector.ts), but the
// booking-flow selectors this module depends on — fare classband names,
// passenger form field ids, payment options — have not been checked
// against a real XeJet search/booking run. Do not treat a successful
// type-check as evidence this works; it needs its own live verification
// pass (same kind of check done for Enugu Air) before use.
export async function bookXeJetOnHold(
  credentials: BookOnHoldCredentials,
  request: BookOnHoldRequest,
  onStage?: OnBookingStage,
  forceFreshLogin?: boolean,
  isCancelled?: () => Promise<boolean>
): Promise<BookOnHoldResult> {
  return bookVarsPlatformOnHold(
    credentials,
    request,
    {
      logTag: "xejet-booking",
      loginUrl: LOGIN_URL,
      requirementsUrl: REQUIREMENTS_URL,
      mmbUrl: MMB_URL,
      airlineLabel: "XeJet",
      businessBeforeFirst: true,
    },
    onStage,
    forceFreshLogin,
    isCancelled
  );
}
