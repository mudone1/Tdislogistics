import { jidNormalizedUser } from "@whiskeysockets/baileys";

// WhatsApp has two ids for one person: the phone number ("...@s.whatsapp.net")
// and a private id ("...@lid"). Either can name a chat.

export interface Me {
  id?: string | null;
  lid?: string | null;
}

/** Where to write to oneself: the private id. WhatsApp refused the number ("bad-request", 2026-12-29). */
export function ownChatId(me: Me): string {
  return jidNormalizedUser(me.lid || me.id || "");
}

export function isOwnChat(me: Me, ownerNumber: string, ...ids: (string | null | undefined)[]): boolean {
  const own = [me.id, me.lid, `${ownerNumber}@s.whatsapp.net`].filter((j): j is string => !!j).map((j) => jidNormalizedUser(j));
  return ids.some((id) => !!id && own.includes(jidNormalizedUser(id)));
}

/** Both ids of a chat, when these two are one of each. */
export function idPair(a: string | null | undefined, b: string | null | undefined): { lid: string; phone: string } | null {
  const both = [a, b].filter((j): j is string => !!j).map((j) => jidNormalizedUser(j));
  const lid = both.find((j) => j.endsWith("@lid"));
  const phone = both.find((j) => j.endsWith("@s.whatsapp.net"));
  return lid && phone ? { lid, phone } : null;
}
