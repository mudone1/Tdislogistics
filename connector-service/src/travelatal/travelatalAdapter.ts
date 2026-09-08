// Thin pass-through adapter, same role as travelportAdapter.ts: makes
// searchTravelAtalFlights() match the (query) => Promise<FlightSearchResult>
// shape that TRAVEL_ASSISTANT_SEARCHERS in server.ts expects. No shape
// translation needed here since TravelAtalSearch.ts already speaks the
// generic FlightSearchQuery/FlightSearchResult types directly.

import type { FlightSearchQuery, FlightSearchResult } from "../../../src/modules/travel-assistant/core/types";
import { searchTravelAtalFlights } from "./TravelAtalSearch";

export async function searchTravelAtalForAssistant(query: FlightSearchQuery): Promise<FlightSearchResult> {
  return searchTravelAtalFlights(query);
}
