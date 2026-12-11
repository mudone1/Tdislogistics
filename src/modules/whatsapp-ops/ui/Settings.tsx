"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOps } from "./OpsShell";
import { lagosShort } from "./labels";
import {
  fillTemplate,
  validateTemplate,
  TEMPLATE_MAX_LENGTH,
  type TemplateDef,
} from "../templates/catalog";

interface TemplateRow extends TemplateDef {
  text: string;
  isCustom: boolean;
  customIgnored: boolean;
  updatedByEmail: string | null;
  updatedAt: string | null;
}

interface HistoryRow {
  id: string;
  at: string;
  email: string | null;
  action: string;
  before: string | null;
  after: string | null;
}

// WhatsApp's own formatting, for the preview: *bold* _italic_ ~strike~ ```mono```.
function whatsappHtml(text: string): string {
  const esc = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return esc
    .replace(/```([\s\S]+?)```/g, "<code>$1</code>")
    .replace(
      /(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=$|[\s).,!?:])/gm,
      "$1<strong>$2</strong>",
    )
    .replace(/(^|[\s(])_(\S(?:[^_\n]*\S)?)_(?=$|[\s).,!?:])/gm, "$1<em>$2</em>")
    .replace(/(^|[\s(])~(\S(?:[^~\n]*\S)?)~(?=$|[\s).,!?:])/gm, "$1<s>$2</s>");
}

export default function Settings() {
  const { api, me } = useOps();
  const isAdmin = me.role === "ops_admin";
  const [rows, setRows] = useState<TemplateRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [onlyEdited, setOnlyEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ templates: TemplateRow[] }>(
        "/api/ops/whatsapp/templates",
      );
      setRows(r.templates);
      setError(null);
      return r.templates;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [api]);

  useEffect(() => {
    void load().then((t) => {
      if (t?.length) {
        setSelected(t[0].key);
        setDraft(t[0].text);
      }
    });
  }, [load]);

  const current = rows?.find((r) => r.key === selected) ?? null;
  const dirty = !!current && draft !== current.text;
  const problems = current ? validateTemplate(current, draft) : [];

  useEffect(() => {
    setHistory(null);
    if (!selected) return;
    api<{ history: HistoryRow[] }>(
      `/api/ops/whatsapp/templates/${encodeURIComponent(selected)}/history`,
    )
      .then((r) => setHistory(r.history))
      .catch(() => setHistory([]));
  }, [api, selected, rows]);

  const choose = (key: string) => {
    if (key === selected) return;
    if (
      dirty &&
      !window.confirm("You have unsaved changes to this message. Discard them?")
    )
      return;
    const row = rows?.find((r) => r.key === key);
    setSelected(key);
    setDraft(row?.text ?? "");
    setNotice(null);
  };

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, TemplateRow[]>();
    for (const r of rows ?? []) {
      if (onlyEdited && !r.isCustom) continue;
      if (
        q &&
        !`${r.label} ${r.description} ${r.text} ${r.group}`
          .toLowerCase()
          .includes(q)
      )
        continue;
      map.set(r.group, [...(map.get(r.group) ?? []), r]);
    }
    return [...map];
  }, [rows, query, onlyEdited]);

  const insert = (name: string) => {
    const el = textRef.current;
    const token = `{${name}}`;
    if (!el) return setDraft((d) => d + token);
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    setDraft(draft.slice(0, start) + token + draft.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = async () => {
    if (!current) return;
    setBusy(true);
    setNotice(null);
    try {
      await api(
        `/api/ops/whatsapp/templates/${encodeURIComponent(current.key)}`,
        { method: "PUT", body: JSON.stringify({ text: draft }) },
      );
      const t = await load();
      setDraft(t?.find((r) => r.key === current.key)?.text ?? draft);
      setNotice({
        tone: "ok",
        text: "Saved. The bot uses the new wording within 30 seconds.",
      });
    } catch (e) {
      setNotice({
        tone: "error",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!current) return;
    if (!window.confirm(`Put "${current.label}" back to the original wording?`))
      return;
    setBusy(true);
    setNotice(null);
    try {
      await api(
        `/api/ops/whatsapp/templates/${encodeURIComponent(current.key)}`,
        { method: "DELETE" },
      );
      await load();
      setDraft(current.defaultText);
      setNotice({
        tone: "ok",
        text: "Back to the original wording. The bot picks it up within 30 seconds.",
      });
    } catch (e) {
      setNotice({
        tone: "error",
        text: e instanceof Error ? e.message : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const samples = Object.fromEntries(
    (current?.placeholders ?? []).map((p) => [p.name, p.sample]),
  );
  const editedCount = rows?.filter((r) => r.isCustom).length ?? 0;

  return (
    <section className="stack-l">
      <div>
        <h1>Settings</h1>
        <p className="muted">
          Reply templates: the fixed messages the bot sends, such as errors,
          prompts, progress messages, Help Center pages and admin alerts.
          Conversation replies written by the AI, and data layouts (PNR first
          line with names under it, flight results, booking amounts),
          aren&apos;t editable here.
        </p>
      </div>
      {error && <div className="card error-card">{error}</div>}
      {!rows && !error && <p className="muted">Loading…</p>}
      {rows && (
        <div className="tpl-layout">
          <div className="card tpl-list">
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search messages"
              aria-label="Search messages"
            />
            <label className="small tpl-filter">
              <input
                type="checkbox"
                checked={onlyEdited}
                onChange={(e) => setOnlyEdited(e.target.checked)}
              />{" "}
              Only edited ({editedCount})
            </label>
            {groups.length === 0 && (
              <p className="muted small">No messages match.</p>
            )}
            {groups.map(([group, items]) => (
              <div key={group} className="tpl-group">
                <div className="tpl-group-title">{group}</div>
                {items.map((r) => (
                  <button
                    key={r.key}
                    className={`tpl-item ${r.key === selected ? "active" : ""}`}
                    onClick={() => choose(r.key)}
                    aria-current={r.key === selected}
                  >
                    <span>{r.label}</span>
                    {r.isCustom && (
                      <span
                        className={`pill ${r.customIgnored ? "pill-danger" : "pill-neutral"}`}
                      >
                        {r.customIgnored ? "Edit ignored" : "Edited"}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>

          {current && (
            <div className="card stack tpl-editor">
              <div>
                <div className="row gap-s">
                  <h2 className="tpl-title">{current.label}</h2>
                  <span className="pill pill-neutral">
                    Seen by: {current.audience}
                  </span>
                </div>
                <p className="muted small">{current.description}</p>
                {current.isCustom && current.updatedAt && (
                  <p className="muted small">
                    Edited by {current.updatedByEmail ?? "an admin"} on{" "}
                    {lagosShort(current.updatedAt)}
                  </p>
                )}
                {current.customIgnored && (
                  <p className="error-text small">
                    The saved edit no longer fits this message, so the bot is
                    using the original wording. Save a corrected version or
                    reset it.
                  </p>
                )}
              </div>

              {current.placeholders.length > 0 && (
                <div className="stack-s">
                  <div className="small strong">Placeholders</div>
                  <div className="row gap-s">
                    {current.placeholders.map((p) => (
                      <button
                        key={p.name}
                        className="chip"
                        disabled={!isAdmin}
                        onClick={() => insert(p.name)}
                        title={`${p.description}${p.required ? " (required)" : ""}`}
                      >
                        {`{${p.name}}`}
                        {p.required ? " *" : ""}
                      </button>
                    ))}
                  </div>
                  <div className="muted small">
                    {current.placeholders
                      .map((p) => `{${p.name}}: ${p.description}`)
                      .join(" · ")}
                    {current.placeholders.some((p) => p.required)
                      ? ". * = must stay in the message."
                      : "."}
                  </div>
                </div>
              )}

              <textarea
                ref={textRef}
                className="input tpl-text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                readOnly={!isAdmin}
                rows={Math.min(18, Math.max(4, draft.split("\n").length + 1))}
                aria-label="Message text"
                spellCheck
              />
              <div className="row gap-s small">
                <span
                  className={
                    draft.length > TEMPLATE_MAX_LENGTH ? "error-text" : "muted"
                  }
                >
                  {draft.length} / {TEMPLATE_MAX_LENGTH} characters
                </span>
                {draft !== current.defaultText && (
                  <span className="muted">
                    · differs from the original wording
                  </span>
                )}
              </div>
              {problems.length > 0 && (
                <ul className="error-text small tpl-problems">
                  {problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              )}

              <div className="stack-s">
                <div className="small strong">Preview (sample values)</div>
                <div
                  className="tpl-preview"
                  dangerouslySetInnerHTML={{
                    __html: whatsappHtml(fillTemplate(draft, samples)),
                  }}
                />
              </div>

              {isAdmin ? (
                <div className="row gap-s">
                  <button
                    className="btn"
                    disabled={busy || !dirty || problems.length > 0}
                    onClick={save}
                  >
                    Save
                  </button>
                  <button
                    className="btn btn-ghost"
                    disabled={busy || !dirty}
                    onClick={() => setDraft(current.text)}
                  >
                    Discard changes
                  </button>
                  <span className="tpl-spacer" />
                  <button
                    className="btn btn-small"
                    disabled={busy || !current.isCustom}
                    onClick={reset}
                  >
                    Reset to original
                  </button>
                </div>
              ) : (
                <p className="muted small">
                  Only admins can change reply templates.
                </p>
              )}
              {notice && (
                <p
                  className={
                    notice.tone === "ok" ? "ok-text small" : "error-text small"
                  }
                >
                  {notice.text}
                </p>
              )}

              <details className="tpl-history">
                <summary className="small strong">
                  Change history{history ? ` (${history.length})` : ""}
                </summary>
                {!history && <p className="muted small">Loading…</p>}
                {history?.length === 0 && (
                  <p className="muted small">
                    Never changed. This is the original wording.
                  </p>
                )}
                {history?.map((h) => (
                  <div key={h.id} className="tpl-history-row">
                    <div className="small">
                      <span className="strong">
                        {h.action === "TEMPLATE_RESET"
                          ? "Reset to original"
                          : "Edited"}
                      </span>{" "}
                      by {h.email ?? "an admin"} on {lagosShort(h.at)}
                    </div>
                    {h.before != null && (
                      <div className="row gap-s">
                        <pre className="tpl-old">{h.before}</pre>
                        {isAdmin && (
                          <button
                            className="btn btn-small btn-ghost"
                            onClick={() => setDraft(h.before!)}
                            title="Puts this wording in the editor; nothing is saved until you press Save"
                          >
                            Use the wording before this change
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </details>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
