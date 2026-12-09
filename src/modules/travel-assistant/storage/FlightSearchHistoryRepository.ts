import { prisma } from "../../airline-connectors/storage/prismaClient";
import type { FlightSearchResult } from "../core/types";

/**
 * Repository pattern — mirrors ChatMemoryRepository/AirlineWalletRepository.
 * One row per completed leg (a round-trip search saves two).
 */
export const FlightSearchHistoryRepository = {
  async saveSearch(sessionId: string, result: FlightSearchResult, airlines: readonly string[]) {
    // Two saves at the same moment (a round trip's two legs, or two chats)
    // can pick the same next number: on a clash, take the one after it.
    let referenceId = await nextReferenceId();
    for (let attempt = 0; ; attempt++) {
      try {
        return await prisma.flightSearchRecord.create({
          data: {
            referenceId,
            sessionId,
            origin: result.query.origin,
            destination: result.query.destination,
            date: result.query.date,
            airlines: [...airlines],
            resultCount: result.options.length,
            resultsJson: result as object,
          },
        });
      } catch (err) {
        const clash = (err as { code?: string })?.code === "P2002";
        if (!clash || attempt >= 8) throw err;
        referenceId = await nextReferenceId(attempt + 1);
      }
    }
  },

  async getByReferenceId(referenceId: string) {
    return prisma.flightSearchRecord.findUnique({ where: { referenceId: referenceId.toUpperCase() } });
  },

  async getRecentForSession(sessionId: string, limit: number) {
    return prisma.flightSearchRecord.findMany({
      where: { sessionId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  },
};

// TDIS-YYYYMMDD-NNN, sequential per day: one more than the highest number
// already used today (a row count went wrong once rows were deleted or two
// saves ran together). `skip` moves further on after a clash.
async function nextReferenceId(skip = 0): Promise<string> {
  const now = new Date();
  const datePart = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const prefix = `TDIS-${datePart}-`;
  const latest = await prisma.flightSearchRecord.findMany({
    where: { referenceId: { startsWith: prefix } },
    select: { referenceId: true },
  });
  const highest = latest.reduce((max, r) => Math.max(max, Number(r.referenceId.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(highest + 1 + skip).padStart(3, "0")}`;
}
