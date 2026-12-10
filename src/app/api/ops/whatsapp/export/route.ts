import { requireOpsUser } from "@/modules/whatsapp-ops/auth/opsAuth";
import { prisma } from "@/modules/airline-connectors/storage/prismaClient";
import {
  getCustomerRankings,
  getGroupAnalytics,
  getMessagingAnalytics,
  parseKind,
} from "@/modules/whatsapp-ops/analytics/queries";
import { toCsv } from "@/modules/whatsapp-ops/analytics/csv";
import {
  clientIp,
  opsRouteError,
  rangeFromRequest,
} from "@/modules/whatsapp-ops/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const lagos = (d: Date | string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(d));

// CSV downloads of the analytics tables (masked numbers only). Every export
// is recorded in the audit log.
export async function GET(req: Request) {
  try {
    const user = await requireOpsUser(req);
    const q = new URL(req.url).searchParams;
    const type = q.get("type");
    const range = rangeFromRequest(req);
    const kind = parseKind(q.get("kind"));
    let csv: string;
    if (type === "messaging") {
      const a = await getMessagingAnalytics(range, kind);
      csv = toCsv(
        ["period_start_lagos", "received", "sent", "failed_sends"],
        a.series.map((s) => [lagos(s.t), s.received, s.sent, s.failed]),
      );
    } else if (type === "customers") {
      const c = await getCustomerRankings(
        range,
        kind,
        "messages",
        "desc",
        5000,
      );
      csv = toCsv(
        [
          "name",
          "phone_masked",
          "messages",
          "bot_responses",
          "active_days",
          "personal_messages",
          "group_messages",
          "quotes",
          "documents",
          "bookings_requested",
          "bookings_succeeded",
          "first_seen_lagos",
          "last_message_lagos",
        ],
        c.customers.map((r) => [
          r.displayName,
          r.phoneMasked,
          r.messages,
          r.responses,
          r.activeDays,
          r.personalMessages,
          r.groupMessages,
          r.flightSearchResponses,
          r.documentResponses,
          r.bookingsRequested,
          r.bookingsSucceeded,
          r.firstSeenAt ? lagos(r.firstSeenAt) : "",
          lagos(r.lastInRange),
        ]),
      );
    } else if (type === "groups") {
      const g = await getGroupAnalytics(range, "messages", "desc");
      csv = toCsv(
        [
          "group",
          "messages",
          "bot_responses",
          "ignored",
          "participants",
          "bookings_requested",
          "bookings_succeeded",
          "last_active_lagos",
        ],
        g.groups.map((r) => [
          r.title,
          r.messages,
          r.responses,
          r.ignored,
          r.participants,
          r.bookingsRequested,
          r.bookingsSucceeded,
          lagos(r.lastActive),
        ]),
      );
    } else {
      return Response.json(
        { error: "type must be messaging, customers or groups" },
        { status: 400 },
      );
    }
    await prisma.opsAuditLog.create({
      data: {
        actor: user.userId,
        email: user.email,
        action: "EXPORT_CSV",
        target: type,
        detail: {
          range: range.preset,
          from: range.fromDate,
          to: range.toDate,
          kind,
        },
        ip: clientIp(req),
      },
    });
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="tdis-whatsapp-${type}-${range.fromDate}_${range.toDate}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return opsRouteError(err);
  }
}
