import { prisma } from "../../airline-connectors/storage/prismaClient";
import { CHANNEL_ID, OpsRequestError } from "../control";
import type { OpsUser } from "../auth/opsAuth";
import { TEMPLATES, TEMPLATE_BY_KEY, validateTemplate } from "./catalog";
import { clearTemplateCache } from "./server";

// Settings → Reply templates: list, save, reset and history. Admin-only
// writes, every change audited with the text before and after.

export async function listTemplates() {
  const rows = await prisma.waReplyTemplate.findMany({
    where: { channelId: CHANNEL_ID },
  });
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    templates: TEMPLATES.map((t) => {
      const row = byKey.get(t.key);
      const invalid = row ? validateTemplate(t, row.text) : [];
      return {
        ...t,
        text: row?.text ?? t.defaultText,
        isCustom: !!row,
        // An edit that no longer validates (e.g. the catalogue changed) is
        // ignored by the bot; say so instead of pretending it's in use.
        customIgnored: invalid.length > 0,
        updatedByEmail: row?.updatedByEmail ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    }),
  };
}

function templateOr404(key: string) {
  const def = TEMPLATE_BY_KEY[key];
  if (!def)
    throw new OpsRequestError(404, "No such reply template", "NOT_FOUND");
  return def;
}

export async function saveTemplate(
  key: string,
  body: { text?: unknown },
  user: OpsUser,
  ip: string | null,
) {
  const def = templateOr404(key);
  if (typeof body.text !== "string")
    throw new OpsRequestError(400, "text is required", "BAD_TEXT");
  const text = body.text.replace(/\r\n/g, "\n");
  const problems = validateTemplate(def, text);
  if (problems.length)
    throw new OpsRequestError(400, problems.join(" "), "INVALID_TEMPLATE");

  const result = await prisma.$transaction(async (tx) => {
    const before = await tx.waReplyTemplate.findUnique({
      where: { channelId_key: { channelId: CHANNEL_ID, key } },
    });
    const previous = before?.text ?? def.defaultText;
    if (text === def.defaultText) {
      // Saving the default wording is a reset: keep the table to real edits.
      if (before)
        await tx.waReplyTemplate.delete({
          where: { channelId_key: { channelId: CHANNEL_ID, key } },
        });
    } else {
      await tx.waReplyTemplate.upsert({
        where: { channelId_key: { channelId: CHANNEL_ID, key } },
        create: {
          channelId: CHANNEL_ID,
          key,
          text,
          updatedBy: user.userId,
          updatedByEmail: user.email,
        },
        update: { text, updatedBy: user.userId, updatedByEmail: user.email },
      });
    }
    if (previous !== text) {
      await tx.opsAuditLog.create({
        data: {
          actor: user.userId,
          email: user.email,
          action:
            text === def.defaultText ? "TEMPLATE_RESET" : "TEMPLATE_UPDATE",
          target: key,
          detail: { before: previous, after: text },
          ip,
        },
      });
    }
    return {
      key,
      text,
      isCustom: text !== def.defaultText,
      changed: previous !== text,
    };
  });
  clearTemplateCache();
  return result;
}

export async function resetTemplate(
  key: string,
  user: OpsUser,
  ip: string | null,
) {
  const def = templateOr404(key);
  return saveTemplate(key, { text: def.defaultText }, user, ip);
}

export async function templateHistory(key: string, limit = 20) {
  templateOr404(key);
  const rows = await prisma.opsAuditLog.findMany({
    where: {
      target: key,
      action: { in: ["TEMPLATE_UPDATE", "TEMPLATE_RESET"] },
    },
    orderBy: { at: "desc" },
    take: limit,
  });
  return {
    history: rows.map((r) => {
      const d = (r.detail ?? {}) as { before?: string; after?: string };
      return {
        id: r.id,
        at: r.at,
        email: r.email,
        action: r.action,
        before: d.before ?? null,
        after: d.after ?? null,
      };
    }),
  };
}
