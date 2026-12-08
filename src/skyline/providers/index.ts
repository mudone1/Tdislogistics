import { ConnectorServiceProvider } from "./ConnectorServiceProvider";
import { MockProvider } from "./MockProvider";
import type { FlightProvider } from "./FlightProvider";

export class ProviderConfigError extends Error {}

// Chooses where fares come from. Live = the TDIS connector service (the
// bot's flight search module). Sample fares are refused on the production
// deployment, so the live site can never quote made-up prices.
export function getFlightProvider(env: Record<string, string | undefined> = process.env): FlightProvider {
  const source = (env.SKYLINE_FLIGHT_SOURCE ?? "connector").toLowerCase();
  if (source === "mock") {
    if (env.VERCEL_ENV === "production") throw new ProviderConfigError("Sample fares are not allowed in production.");
    return new MockProvider();
  }
  if (!env.CONNECTOR_SERVICE_URL || !env.CONNECTOR_SERVICE_API_KEY) {
    throw new ProviderConfigError("CONNECTOR_SERVICE_URL and CONNECTOR_SERVICE_API_KEY must be set.");
  }
  return new ConnectorServiceProvider(env.CONNECTOR_SERVICE_URL.replace(/\/$/, ""), env.CONNECTOR_SERVICE_API_KEY);
}
