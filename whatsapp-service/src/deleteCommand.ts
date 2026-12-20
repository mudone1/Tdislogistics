// "D" replying to a message the bot sent: that message is deleted for
// everyone (TDIS, 2026-12-20). Only the number that sent it can delete it.

export function isDeleteCommand(text: string, quotedId: string | null | undefined): boolean {
  return !!quotedId && /^\s*(?:@\S+\s+)?d\s*[.!]?\s*$/i.test(text);
}

export interface DeleteDeps {
  /** True when this number's bot sent that message in that chat. */
  sentByBot(chatJid: string, waMessageId: string): Promise<boolean>;
  remove(chatJid: string, waMessageId: string): Promise<void>;
}

export async function deleteBotMessage(chatJid: string, quotedId: string, deps: DeleteDeps): Promise<"deleted" | "not_ours" | "failed"> {
  try {
    if (!(await deps.sentByBot(chatJid, quotedId))) return "not_ours";
    await deps.remove(chatJid, quotedId);
    return "deleted";
  } catch (err) {
    console.error(`[delete] couldn't delete ${quotedId} in ${chatJid}:`, err);
    return "failed";
  }
}
