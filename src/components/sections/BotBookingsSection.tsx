"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { staffFetch } from "@/modules/staff/ui/staffClient";
import "./airlineConnector.css";

// Bookings the WhatsApp booking desk put on hold, and which of them staff
// have since issued (the bot reads the issued ticket posted in the group).

interface BotBooking {
  id: string;
  airline: string;
  route: string;
  date: string;
  time: string | null;
  passengers: string;
  pnr: string;
  holdAmount: number | null;
  currency: string;
  group: string | null;
  staff: string | null;
  bookedAt: string;
  issued: boolean;
  issuedAt: string | null;
  issuedAmount: number | null;
  issuedPassengers: string | null;
  voided: boolean;
  voidedTickets: number;
  voidedAt: string | null;
  voidedBy: string | null;
  voidedAmount: number | null;
}

const AIRLINE: Record<string, string> = {
  UNITED: "United Nigeria",
  ENUGU: "Enugu Air",
  RANO: "Rano Air",
  XEJET: "XeJet",
  VALUEJET: "ValueJet",
};

const money = (n: number | null, currency: string) => (n == null ? "—" : `${currency === "NGN" ? "" : `${currency} `}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "—";

type Filter = "all" | "hold" | "issued" | "voided";

export default function BotBookingsSection() {
  const [rows, setRows] = useState<BotBooking[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const load = useCallback(async () => {
    const res = await staffFetch("/api/staff/bot-bookings");
    if (!res.ok) {
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't load bookings");
      return;
    }
    setError("");
    setRows(((await res.json()) as { bookings: BotBooking[] }).bookings);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const shown = useMemo(() => rows?.filter((r) => (filter === "all" ? true : filter === "issued" ? r.issued : filter === "voided" ? r.voidedTickets > 0 : !r.issued && !r.voided)) ?? [], [rows, filter]);
  const issuedCount = rows?.filter((r) => r.issued).length ?? 0;
  const issuedTotal = rows?.filter((r) => r.issued).reduce((sum, r) => sum + (r.issuedAmount ?? 0), 0) ?? 0;
  const voidedCount = rows?.reduce((sum, r) => sum + r.voidedTickets, 0) ?? 0;
  const voidedTotal = rows?.reduce((sum, r) => sum + (r.voidedAmount ?? 0), 0) ?? 0;

  return (
    <div className="ac-page">
      <div className="ac-intro">
        <h2>Bot Bookings</h2>
        <p>
          Holds the WhatsApp bot made. A booking turns <b>Issued</b> when staff post its issued ticket in the customer&apos;s group, and
          <b> Voided</b> when that ticket picture is deleted for everyone.
        </p>
      </div>
      {error && <div className="ac-error">{error}</div>}
      {!rows && !error && <div className="ac-loading">Loading…</div>}
      {rows && (
        <>
          <div className="bb-bar">
            <div className="bb-stats">
              <span>
                <b>{rows.length}</b> booked
              </span>
              <span>
                <b>{issuedCount}</b> issued
              </span>
              <span>
                <b>{issuedTotal.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b> issued value
              </span>
              <span>
                <b>{voidedCount}</b> voided
              </span>
              <span>
                <b>{voidedTotal.toLocaleString("en-US", { maximumFractionDigits: 2 })}</b> voided value
              </span>
            </div>
            <div className="bb-filters">
              {(["all", "hold", "issued", "voided"] as Filter[]).map((f) => (
                <button key={f} className={`ac-btn ghost${filter === f ? " on" : ""}`} onClick={() => setFilter(f)}>
                  {f === "all" ? "All" : f === "hold" ? "On hold" : f === "issued" ? "Issued" : "Voided"}
                </button>
              ))}
              <button className="ac-btn ghost" onClick={load}>
                Refresh
              </button>
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="ac-loading">No bookings here yet.</div>
          ) : (
            <div className="bb-table-wrap">
              <table className="bb-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>PNR</th>
                    <th>Airline</th>
                    <th>Flight</th>
                    <th>Passenger</th>
                    <th>Group</th>
                    <th>Login used</th>
                    <th>Hold price</th>
                    <th>Issued price</th>
                    <th>Booked</th>
                    <th>Issued</th>
                    <th>Voided</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <span className={`bb-pill${r.issued ? " issued" : r.voided ? " voided" : ""}`}>{r.issued ? "Issued" : r.voided ? "Voided" : "On hold"}</span>
                      </td>
                      <td className="bb-pnr">{r.pnr}</td>
                      <td>{AIRLINE[r.airline] ?? r.airline}</td>
                      <td>
                        {r.route}
                        <small>
                          {r.date}
                          {r.time ? ` ${r.time}` : ""}
                        </small>
                      </td>
                      <td>
                        {r.passengers}
                        {r.issuedPassengers && r.issuedPassengers.toLowerCase() !== r.passengers.toLowerCase() && <small>Ticket: {r.issuedPassengers}</small>}
                      </td>
                      <td>{r.group ?? "—"}</td>
                      <td>{r.staff ?? "—"}</td>
                      <td>{money(r.holdAmount, r.currency)}</td>
                      <td>{r.issued ? money(r.issuedAmount, r.currency) : "—"}</td>
                      <td>{when(r.bookedAt)}</td>
                      <td>{when(r.issuedAt)}</td>
                      <td>
                        {when(r.voidedAt)}
                        {r.voidedTickets > 0 && (
                          <small>
                            {money(r.voidedAmount, r.currency)}
                            {r.voidedBy ? `, ${r.voidedBy}` : ""}
                          </small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
