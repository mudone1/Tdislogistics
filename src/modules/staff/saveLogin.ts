import { connectorServiceClient } from "@/lib/connectorServiceClient";
import { encryptSecret } from "@/modules/airline-connectors/services/CredentialService";
import { checkMessage } from "@/modules/airline-connectors/services/loginCheck";
import { UserCredentialRepository } from "@/modules/airline-connectors/storage/UserCredentialRepository";
import { isCraneAirline } from "@/modules/travel-assistant/booking/crane/cranePortals";
import { clearRefusedLogin, clearSignInAlert, forgetSignIn } from "@/modules/travel-assistant/booking/airpeace/sessionStore";
import { STAFF_LOGIN_AIRLINE_NAMES, type StaffLoginAirline } from "./airlineLogins";

/** Saves a staff member's login and has the airline asked, once, whether it is right. */
export async function saveStaffLogin(userId: string, airline: StaffLoginAirline, username: string, password: string): Promise<{ checking: boolean }> {
  await UserCredentialRepository.upsert(userId, airline, { encryptedUsername: encryptSecret(username), encryptedPassword: encryptSecret(password) });
  // Air Peace, Aero, Ibom, Arik: the bot signs in afresh with this login on the next quote.
  if (isCraneAirline(airline)) {
    await forgetSignIn(airline);
    await clearSignInAlert(airline);
    await clearRefusedLogin(airline, username); // a new password: the bot may use this login again
  }
  if (airline === "OVERLAND") {
    await UserCredentialRepository.setConnectionStatus(userId, airline, "CONFIGURED"); // signs in on the office computer only
    return { checking: false };
  }
  await UserCredentialRepository.setConnectionStatus(userId, airline, "CHECKING");
  const started = await connectorServiceClient.checkLogin(userId, airline).catch(() => null);
  if (started?.ok) return { checking: true };
  await UserCredentialRepository.setConnectionStatus(userId, airline, "CONFIGURED", checkMessage(STAFF_LOGIN_AIRLINE_NAMES[airline], { outcome: "unclear", words: null }) ?? undefined);
  return { checking: false };
}
