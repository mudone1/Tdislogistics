import { airlineKeyToDisplayName } from "../core/airlineNameMap";
import type { IAirlineConnector } from "../interfaces/IAirlineConnector";
import type { AirlineKey } from "../core/types";
import { AirPeaceConnector } from "../connectors/airpeace/AirPeaceConnector";
import { AeroConnector } from "../connectors/aero/AeroConnector";
import { ArikConnector } from "../connectors/arik/ArikConnector";
import { IbomConnector } from "../connectors/ibom/IbomConnector";
import { NGEagleConnector } from "../connectors/ngeagle/NGEagleConnector";
import { EnuguConnector } from "../connectors/enugu/EnuguConnector";
import { UnitedConnector } from "../connectors/united/UnitedConnector";
import { RanoConnector } from "../connectors/rano/RanoConnector";
import { XeJetConnector } from "../connectors/xejet/XeJetConnector";
import { ValueJetConnector } from "../connectors/valuejet/ValueJetConnector";

export interface ConnectorMeta {
  airline: AirlineKey;
  displayName: string;
}

/**
 * Simple DI container / factory. SyncService and API routes ask this
 * registry for a connector by AirlineKey — they never import a concrete
 * connector class directly. That's what makes adding Category B airlines
 * later a registry-only change (see connectors/README.md).
 */
// UNITED_USF is a second United login for reschedules only: no connector of its own.
const factories: Partial<Record<AirlineKey, () => IAirlineConnector>> = {
  AIRPEACE: () => new AirPeaceConnector(),
  AERO: () => new AeroConnector(),
  ARIK: () => new ArikConnector(),
  IBOM: () => new IbomConnector(),
  NGEAGLE: () => new NGEagleConnector(),
  ENUGU: () => new EnuguConnector(),
  UNITED: () => new UnitedConnector(),
  RANO: () => new RanoConnector(),
  XEJET: () => new XeJetConnector(),
  VALUEJET: () => new ValueJetConnector(),
};

export const ConnectorRegistry = {
  create(airline: AirlineKey): IAirlineConnector {
    const factory = factories[airline];
    if (!factory) {
      throw new Error(
        `No connector registered for "${airline}". If this is a Category B airline, ` +
          `see connectors/README.md — it hasn't been implemented yet.`
      );
    }
    return factory();
  },

  listAll(): ConnectorMeta[] {
    return (Object.keys(factories) as AirlineKey[]).map((airline) => {
      const instance = factories[airline]!();
      return { airline, displayName: instance.displayName };
    });
  },

  isImplemented(airline: string): airline is AirlineKey {
    return airline in factories;
  },

  getDisplayName(airline: AirlineKey): string {
    const factory = factories[airline];
    if (!factory) return airlineKeyToDisplayName(airline);
    const instance = factory();
    return instance.displayName;
  },
};
