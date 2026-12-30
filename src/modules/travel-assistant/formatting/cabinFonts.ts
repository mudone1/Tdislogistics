// Cabin names in a quote, each in its own font (TDIS, 2026-12-30), so a
// customer sees at once which price is economy and which is business. Only the
// name is styled: the time, price and seats stay in ordinary, copyable letters.
// The WhatsApp service loads this file too: keep it free of other imports.

const styled = (text: string, upper: number, lower: number): string =>
  Array.from(text, (c) => {
    if (c >= "A" && c <= "Z") return String.fromCodePoint(upper + c.charCodeAt(0) - 65);
    if (c >= "a" && c <= "z") return String.fromCodePoint(lower + c.charCodeAt(0) - 97);
    return c;
  }).join("");

const FONTS: Record<string, string> = {
  Economy: styled("Economy", 0x1d5d4, 0x1d5ee), // bold, straight letters
  "Premium Eco": styled("Premium Economy", 0x1d63c, 0x1d656), // bold, slanted
  Business: styled("BUSINESS", 0x1d400, 0x1d41a), // bold capitals with serifs
};

/** "Economy", "Premium Eco" or "Business" as a quote shows it. */
export const cabinLabel = (bucket: string): string => FONTS[bucket] ?? bucket;

/** Styled letters and digits back to ordinary ones, for a quote someone tags or copies back to the bot. */
export const plainLetters = (text: string): string => text.replace(/[\u{1D400}-\u{1D7FF}]/gu, (c) => c.normalize("NFKC"));
