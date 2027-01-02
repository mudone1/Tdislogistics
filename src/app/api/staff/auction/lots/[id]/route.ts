import { after } from "next/server";
import { AuctionError, auctionErrorResponse } from "@/modules/auction/access";
import { alertCancelled } from "@/modules/auction/alerts";
import { cancelLot, publishLot, record, saveLot } from "@/modules/auction/staff";
import { requireStaff, StaffAuthError, staffErrorResponse } from "@/modules/staff/staffAuth";

export const dynamic = "force-dynamic";

// PATCH { action: "save" | "publish" | "cancel", …fields when saving }
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const staff = await requireStaff(req);
    const { id } = await params;
    const { action, ...body } = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (action === "save") await saveLot(id, body, staff.id);
    else if (action === "publish") await publishLot(id);
    else if (action === "cancel") {
      const { title, wasLive } = await cancelLot(id);
      if (wasLive) after(() => alertCancelled(id, title).catch((err) => console.error("[auction] cancel alert failed:", err)));
    } else throw new AuctionError(400, "Unknown action");
    await record(staff, `AUCTION_LOT_${String(action).toUpperCase()}`, id);
    return Response.json({ ok: true });
  } catch (err) {
    return err instanceof StaffAuthError ? staffErrorResponse(err) : auctionErrorResponse(err);
  }
}
