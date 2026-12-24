import { guarded } from "@/modules/staff/apiGuard";
import { NextResponse } from "next/server";
import { parseIdDocumentImage } from "@/modules/travel-assistant/passport/PassportParser";
import { ChatMemoryRepository } from "@/modules/travel-assistant/storage/ChatMemoryRepository";
import { loadSlots } from "@/modules/travel-assistant/ai/ConversationOrchestrator";
import { toSurnameCase, toTitleCase } from "@/modules/travel-assistant/nameFormat";
import { replyText } from "@/modules/whatsapp-ops/templates/server";

export const runtime = "nodejs";
export const maxDuration = 60;

// multipart/form-data: "file" (image), "sessionKey" (required), optional
// "displayName"/"isAuthenticated" — same field set as ChatIdentity, shared
// by both the web chat and the WhatsApp proxy. Accepts any official photo
// ID (passport, National ID, driver's license, voter's card, ...), not
// just passports — see PassportParser.ts.
async function handlePOST(req: Request) {
  const form = await req.formData().catch(() => null);
  if (!form) {
    return NextResponse.json({ error: "Expected multipart/form-data" }, { status: 400 });
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "A file is required (field name: file)" }, { status: 400 });
  }

  const sessionKey = form.get("sessionKey");
  if (typeof sessionKey !== "string" || !sessionKey.trim()) {
    return NextResponse.json({ error: "sessionKey is required" }, { status: 400 });
  }

  const displayNameRaw = form.get("displayName");
  const displayName = typeof displayNameRaw === "string" && displayNameRaw.trim() ? displayNameRaw : null;
  const isAuthenticated = form.get("isAuthenticated") === "true";

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await parseIdDocumentImage(buffer, file.type || "image/jpeg");

    if (!result.isIdDocument) {
      return NextResponse.json({ isIdDocument: false });
    }

    const session = await ChatMemoryRepository.getOrCreateSession(sessionKey, displayName, isAuthenticated);

    if (!result.readable) {
      const reply = await replyText("doc.id_unreadable");
      await ChatMemoryRepository.appendMessage(session.id, "USER", "[ID image uploaded]");
      await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
      return NextResponse.json({ isIdDocument: true, readable: false, reply });
    }

    // Surname ALL CAPS, given name(s) Title Case — matches how the ID
    // itself prints the name, e.g. "ABDULWAHAB Muhammad".
    const formattedFirstName = result.firstName?.trim() ? toTitleCase(result.firstName) : null;
    const formattedLastName = result.lastName?.trim() ? toSurnameCase(result.lastName) : null;

    const slots = loadSlots(session);
    if (formattedFirstName) slots.passengerFirstName = formattedFirstName;
    if (formattedLastName) slots.passengerLastName = formattedLastName;
    if (result.dateOfBirth) slots.passengerDateOfBirth = result.dateOfBirth;
    await ChatMemoryRepository.updateSlots(session.id, slots);

    // Just the name, no labels — surname first, e.g. "ABDULWAHAB Muhammad".
    // Date of birth is still captured into slots above (for booking reuse)
    // but never shown in the reply. Falls back to fullName when either
    // half is missing (e.g. a single-word name with no split).
    const reply =
      formattedFirstName && formattedLastName
        ? `${formattedLastName} ${formattedFirstName}`
        : result.fullName ?? "";
    await ChatMemoryRepository.appendMessage(session.id, "USER", "[ID image uploaded]");
    await ChatMemoryRepository.appendMessage(session.id, "ASSISTANT", reply);
    return NextResponse.json({ isIdDocument: true, readable: true, reply });
  } catch (err) {
    console.error("[assistant/passport] failed:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export const POST = guarded("staffOrBot", handlePOST);
