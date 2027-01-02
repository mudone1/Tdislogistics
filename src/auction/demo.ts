// Sample lots and sample bidders. Replace this file (and the calls to it in
// store.ts) with a server feed to run real auctions.
import { YOU, minBid, phaseOf, placeBid, topBid, type Lot } from "@/modules/auction/engine";

const RIVALS = ["Ade K.", "Chioma O.", "Musa B.", "Tunde A.", "Ngozi E."];
const MIN = 60_000;

type Seed = Omit<Lot, "opensAt" | "endsAt" | "bids" | "watching" | "seen"> & { closesIn: number; opensIn?: number; opening: number };

const SEEDS: Seed[] = [
  {
    id: "abuja-return", number: 1, title: "Lagos to Abuja return for two", summary: "Two economy seats, out Friday and back Sunday.",
    facts: [["Route", "LOS – ABV – LOS"], ["Cabin", "Economy"], ["Baggage", "20 kg each"], ["Passengers", "2 adults"]],
    category: "Travel", art: "ticket", tint: "#CFE6FA", start: 90_000, step: 5_000, closesIn: 12 * MIN, opening: 4, rivalCap: 165_000,
  },
  {
    id: "headphones", number: 2, title: "Noise-cancelling headphones", summary: "Over-ear, boxed and unopened.",
    facts: [["Condition", "New"], ["Battery", "30 hours"], ["Colour", "Midnight blue"], ["Pickup", "Lagos office"]],
    category: "Gadgets", art: "headphones", tint: "#F6DFC6", start: 60_000, step: 5_000, closesIn: 3.4 * MIN, opening: 3, rivalCap: 110_000,
  },
  {
    id: "suitcases", number: 3, title: "Two-piece suitcase set", summary: "Cabin and hold sizes, hard shell, four wheels.",
    facts: [["Condition", "New"], ["Sizes", "20 and 28 inch"], ["Lock", "Built in"], ["Pickup", "Lagos office"]],
    category: "Travel", art: "suitcase", tint: "#FFE3A6", start: 40_000, step: 2_500, closesIn: 24 * MIN, opening: 5, rivalCap: 85_000,
  },
  {
    id: "phone", number: 4, title: "Smartphone, 256 GB", summary: "Dual SIM, sealed, with a one-year warranty.",
    facts: [["Condition", "New"], ["Storage", "256 GB"], ["SIM", "Dual"], ["Warranty", "1 year"]],
    category: "Gadgets", art: "phone", tint: "#D8D5F7", start: 250_000, step: 10_000, closesIn: 58 * MIN, opening: 6, rivalCap: 420_000,
  },
  {
    id: "red-saloon", number: 5, title: "Red saloon car, 2018", summary: "Automatic, 64,000 km, papers complete.",
    facts: [["Mileage", "64,000 km"], ["Gearbox", "Automatic"], ["Fuel", "Petrol"], ["Viewing", "By appointment"]],
    category: "Vehicles", art: "car", tint: "#F9CFC8", start: 6_500_000, step: 100_000, closesIn: 160.5 * MIN, opening: 7, rivalCap: 8_900_000,
  },
  {
    id: "watch", number: 6, title: "Steel chronograph watch", summary: "Sapphire glass, 42 mm case, boxed.",
    facts: [["Condition", "New"], ["Case", "42 mm steel"], ["Water", "100 m"], ["Pickup", "Lagos office"]],
    category: "Fashion", art: "watch", tint: "#CDEBE3", start: 120_000, step: 5_000, opensIn: 15 * MIN, closesIn: 75 * MIN, opening: 0, rivalCap: 210_000,
  },
  {
    id: "smart-tv", number: 7, title: "Smart TV, 55 inch", summary: "4K screen with wall bracket, sealed in its box.",
    facts: [["Condition", "New"], ["Screen", "55 inch 4K"], ["Warranty", "1 year"], ["Pickup", "Lagos office"]],
    category: "Home", art: "tv", tint: "#D5E8F7", start: 300_000, step: 10_000, closesIn: 7.2 * MIN, opening: 5, rivalCap: 480_000,
  },
  {
    id: "handbag", number: 8, title: "Leather handbag", summary: "Structured bag with gold fittings and a dust cover.",
    facts: [["Condition", "New"], ["Material", "Leather"], ["Colour", "Berry"], ["Pickup", "Lagos office"]],
    category: "Fashion", art: "handbag", tint: "#F7D3DF", start: 45_000, step: 2_500, closesIn: 36 * MIN, opening: 4, rivalCap: 90_000,
  },
];

export function seedLots(now: number): Lot[] {
  return SEEDS.map(({ closesIn, opensIn, opening, ...s }) => ({
    ...s,
    opensAt: opensIn ? now + opensIn : now - 60 * MIN,
    endsAt: now + closesIn,
    bids: Array.from({ length: opening }, (_, i) => ({
      who: RIVALS[(i + s.number) % RIVALS.length],
      amount: s.start + s.step * i,
      at: now - (opening - i) * 4 * MIN,
    })),
    watching: false,
    seen: false,
  }));
}

/** One second of sample bidding: keener near the end, and quick to answer you. */
export function rivalBid(lot: Lot, now: number, random: () => number = Math.random): Lot {
  if (phaseOf(lot, now) !== "live") return lot;
  const left = (lot.endsAt - now) / 1000;
  const top = topBid(lot);
  const chance = (left < 20 ? 0.16 : left < 300 ? 0.05 : 0.008) * (top?.who === YOU ? 1.6 : 1);
  if (left < 1.5 || random() > chance || minBid(lot) > (lot.rivalCap ?? 0)) return lot;
  const others = RIVALS.filter((r) => r !== top?.who);
  const result = placeBid(lot, others[Math.floor(random() * others.length)], minBid(lot), now);
  return result.ok ? result.lot : lot;
}
