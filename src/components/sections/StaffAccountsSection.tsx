"use client";

import { useCallback, useEffect, useState } from "react";
import { staffFetch, type StaffProfile } from "@/modules/staff/ui/staffClient";
import { useApp } from "@/lib/store";
import "./airlineConnector.css";

// Admin: approve new staff sign-ups, and give or remove admin rights.

const STATUS_LABEL: Record<StaffProfile["status"], string> = {
  PENDING: "Waiting for approval",
  APPROVED: "Approved",
  REJECTED: "Not approved",
};

export default function StaffAccountsSection() {
  const { currentUser, showToast } = useApp();
  const [staff, setStaff] = useState<StaffProfile[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await staffFetch("/api/staff/accounts");
    if (!res.ok) {
      setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't load staff");
      return;
    }
    setStaff(((await res.json()) as { staff: StaffProfile[] }).staff);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(person: StaffProfile, action: "approve" | "reject" | "make-admin" | "remove-admin") {
    setBusyId(person.id);
    const res = await staffFetch(`/api/staff/accounts/${person.id}`, { method: "PATCH", body: JSON.stringify({ action }) });
    setBusyId(null);
    if (!res.ok) {
      showToast(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Couldn't update", "warn");
      return;
    }
    showToast(`✓ ${person.firstName} updated`, "success");
    load();
  }

  const waiting = staff?.filter((s) => s.status === "PENDING").length ?? 0;

  return (
    <div className="ac-page">
      <div className="ac-intro">
        <h2>Staff Accounts</h2>
        <p>{waiting > 0 ? `${waiting} sign-up${waiting > 1 ? "s" : ""} waiting for approval.` : "Everyone who has signed up to the back office."}</p>
      </div>
      {error && <div className="ac-error">{error}</div>}
      {!staff && !error && <div className="ac-loading">Loading…</div>}
      <div className="sa-list">
        {staff?.map((person) => {
          const self = person.id === currentUser?.uid;
          return (
            <div key={person.id} className={`sa-row ${person.status.toLowerCase()}`}>
              <div className="sa-avatar">{person.firstName.charAt(0)}</div>
              <div className="sa-info">
                <div className="sa-name">
                  {person.firstName} {person.lastName}
                  {person.isAdmin && <span className="sa-tag">Admin</span>}
                  {self && <span className="sa-tag you">You</span>}
                </div>
                <div className="sa-meta">
                  {person.email} · {STATUS_LABEL[person.status]}
                </div>
              </div>
              {!self && (
                <div className="ac-actions">
                  {person.status !== "APPROVED" && (
                    <button className="ac-btn" disabled={busyId === person.id} onClick={() => act(person, "approve")}>
                      Approve
                    </button>
                  )}
                  {person.status === "PENDING" && (
                    <button className="ac-btn ghost" disabled={busyId === person.id} onClick={() => act(person, "reject")}>
                      Decline
                    </button>
                  )}
                  {person.status === "APPROVED" && !person.isAdmin && (
                    <button className="ac-btn ghost" disabled={busyId === person.id} onClick={() => act(person, "make-admin")}>
                      Make admin
                    </button>
                  )}
                  {person.status === "APPROVED" && person.isAdmin && (
                    <button className="ac-btn ghost" disabled={busyId === person.id} onClick={() => act(person, "remove-admin")}>
                      Remove admin
                    </button>
                  )}
                  {person.status === "APPROVED" && (
                    <button className="ac-btn ghost danger" disabled={busyId === person.id} onClick={() => confirm(`Remove ${person.firstName}'s access?`) && act(person, "reject")}>
                      Remove access
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
