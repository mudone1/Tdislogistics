// The bot's version (TDIS, 2026-12-26: started at 2.0). Raise it and the date
// with every update staff would notice: 2.1, 2.2 ... Staff see it by sending
// "version" to the bot in a private chat.
export const BOT_VERSION = "2.30";
export const BOT_UPDATED = "2026-12-30"; // Lagos date

export const isVersionCommand = (text: string) => /^\s*(?:@\S+\s+)?(?:bot\s+)?version\s*[?.!]?\s*$/i.test(text);

export function versionReply(): string {
  const date = new Date(`${BOT_UPDATED}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `*TDIS Bot version ${BOT_VERSION}*\n\nUpdated ${date}`;
}
