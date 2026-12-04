"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { AgentResult, ComplianceResult, Context, Draft, FinalStatus, RuleHit, StepMeta, Ticket, Triage } from "@/lib/types";
import type { StoredStep, StoredTicket } from "@/lib/store";
import type { RouteDecision } from "@/lib/routing";
import type { Avoidance, Lever, TestRun } from "@/app/api/inbox/route";
import { LEVERS } from "@/lib/avoidance";
import { ISSUE_LABELS } from "@/lib/types";
import { removedParts } from "@/lib/removed";
import { stripFrame } from "@/lib/frame";
import { serviceCost, type CostInputs, type Metrics, type Source } from "@/lib/metrics";
import { matchesQuery, USERS, type Knowledge, type User } from "@/lib/knowledge-view";
import type { Fit, GorgiasRow } from "@/lib/gorgias";

// ---------- data from /api/inbox ----------

type InboxData = {
  brand: { displayName: string; disclaimer: string; tagline: string; formPlaceholder: string; wordListExamples: string[] };
  live: StoredTicket[];
  live_error: boolean;
  examples: { ticket: Ticket; result: AgentResult | null }[];
  test_runs: TestRun[];
  messy: { runs: TestRun[]; tickets: { ticket: Ticket & { messy_kind: string; topic: string; why_expected: string; expected_route?: string }; result: AgentResult | null }[] };
  avoidance: Avoidance | null;
  knowledge: Knowledge;
  gorgias: { note: string; rows: GorgiasRow[] };
  metrics: Metrics;
  inbound_address: string | null;
  model: string;
  live_enabled: boolean;
  max_body_chars: number;
  test_order: { number: string; email: string } | null;
};

type Tab = "try" | "examples" | "results" | "avoid" | "knowledge" | "gorgias" | "metrics";
const ROUTES = ["Automatisierung", "Service-Partner", "Team"] as const;
const LEVER_LABEL: Record<Lever, string> = LEVERS;
const ROUTE_CLASS: Record<string, string> = { Automatisierung: "auto", "Service-Partner": "partner", Team: "team" };

// One shape for the result card, built from a saved example or from a live ticket's steps.
type View = {
  id: string;
  from: string;
  subject: string;
  body: string;
  routing?: RouteDecision;
  triage?: Triage;
  context?: Context;
  draft?: Draft;
  compliance?: ComplianceResult;
  status: FinalStatus | "processing";
  status_reasons: string[];
  model?: string;
  total_ms?: number;
  steps?: Record<string, StepMeta>;
  expected_route?: string;
  /** Live: the ticket never reached the agent (live mode off, limit). */
  notProcessed?: string;
  /** Live: steps so far, for the progress list. */
  liveSteps?: StoredStep[];
};

function exampleView(ticket: Ticket, r: AgentResult): View {
  return {
    id: ticket.id, from: ticket.from_email, subject: ticket.subject, body: ticket.body,
    routing: r.routing, triage: r.triage, context: r.context, draft: r.draft, compliance: r.compliance,
    status: r.status, status_reasons: r.status_reasons, model: r.meta.model, total_ms: r.meta.total_ms, steps: r.meta.steps,
    expected_route: ticket.expected_route,
  };
}

function detailOf<T>(steps: StoredStep[], step: string): T | undefined {
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i].step === step && steps[i].state === "done") return steps[i].detail as T;
  return undefined;
}

function liveView(t: StoredTicket, model: string): View {
  const triage = detailOf<Triage>(t.steps, "triage");
  const decision = detailOf<{ reasons: string[]; compliance?: ComplianceResult }>(t.steps, "decision");
  const received = t.steps.find((s) => s.step === "received");
  return {
    id: t.ticket_id, from: t.from_masked, subject: t.subject, body: t.body,
    routing: detailOf<RouteDecision>(t.steps, "routing"), triage,
    context: detailOf<Context>(t.steps, "context"), draft: detailOf<Draft>(t.steps, "draft"),
    // The decision step carries the reply with greeting and signature (set by code after the check).
    compliance: decision?.compliance ?? detailOf<ComplianceResult>(t.steps, "compliance"),
    status: (t.status as FinalStatus) || "processing", status_reasons: decision?.reasons ?? [],
    model, total_ms: Math.max(0, new Date(t.updated_at).getTime() - new Date(t.received_at).getTime()),
    notProcessed: !triage && t.status !== "processing" ? received?.label_de : undefined,
    liveSteps: t.steps,
  };
}

// ---------- small pieces ----------

function RouteChip({ route, small }: { route?: string; small?: boolean }) {
  if (!route) return null;
  return <span className={`route-chip ${ROUTE_CLASS[route] ?? ""} ${small ? "small" : ""}`}>{route}</span>;
}

const HEALTH_CODE_FLAGS = ["pregnancy", "medication", "skin_reaction", "health_complaint"];
const HEALTH_AI_FLAGS = ["health_condition", "medication", "pregnancy", "allergy", "skin_reaction", "child", "child_under_12_months"];

function chipsFor(v: View): { label: string; tone: "ok" | "warn" | "danger" | "neutral" }[] {
  const flags = v.routing?.flags ?? [];
  const risk = v.triage?.risk_flags ?? [];
  const chips: { label: string; tone: "ok" | "warn" | "danger" | "neutral" }[] = [];
  if (flags.some((f) => HEALTH_CODE_FLAGS.includes(f)) || risk.some((f) => HEALTH_AI_FLAGS.includes(f))) chips.push({ label: "Gesundheit", tone: "warn" });
  if (flags.includes("refund_to_other_address")) chips.push({ label: "Betrugsverdacht", tone: "danger" });
  if (flags.includes("other_customer_data")) chips.push({ label: "Datenschutz", tone: "danger" });
  if (flags.includes("prompt_injection")) chips.push({ label: "Manipulationsversuch", tone: "danger" });
  if (v.context?.order) chips.push({ label: `Bestellung gefunden (${v.context.order.order_number})`, tone: "ok" });
  else if (v.context?.order_owner_mismatch) chips.push({ label: "Bestellung gehört jemand anderem", tone: "warn" });
  else if (v.context) chips.push({ label: "Keine Bestellung", tone: "neutral" });
  if (v.context?.shop_unavailable) chips.push({ label: "Shop nicht erreichbar", tone: "warn" });
  if (v.context?.order_source === "shopify") chips.push({ label: "Quelle: Shopify Dev Store", tone: "neutral" });
  if (v.status === "ready_to_send") chips.push({ label: "Sendefertig", tone: "ok" });
  if (v.status === "needs_review") chips.push({ label: "Ein Mensch prüft vor dem Senden", tone: "neutral" });
  if (v.status === "blocked") chips.push({ label: "Blockiert", tone: "danger" });
  return chips;
}

const DECIDED_BY: Record<RouteDecision["decided_by"], string> = {
  code_rule: "Feste Regel im Code",
  ai_risk_flag: "Risiko-Flag der KI",
  ai_category: "KI-Kategorie und feste Tabelle im Code",
  fallback: "Sicherheitsnetz im Code",
};

const STEP_LABELS: [string, string][] = [
  ["triage", "Einordnung"], ["routing", "Route"], ["context", "Bestellung suchen"],
  ["draft", "Antwortentwurf"], ["compliance", "Prüfung"], ["decision", "Entscheidung"],
];

function Progress({ steps }: { steps: StoredStep[] }) {
  return (
    <ol className="progress">
      {STEP_LABELS.map(([key, label]) => {
        const last = steps.filter((s) => s.step === key).pop();
        const state = last?.state ?? "pending";
        return (
          <li key={key} className={state}>
            <span className="dot">{state === "running" ? <span className="spinner" /> : state === "done" ? "✓" : ""}</span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}

function highlight(text: string, hits: RuleHit[]) {
  if (!hits.length) return text;
  const words = [...new Set(hits.map((h) => h.match))].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return text.split(new RegExp(`(${words.join("|")})`, "gi")).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p));
}

function WordListTest({ examples }: { examples: string[] }) {
  const [text, setText] = useState("");
  const [hits, setHits] = useState<RuleHit[] | null>(null);
  async function check() {
    const res = await fetch("/api/check-words", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    const j = await res.json();
    setHits(res.ok ? j.hits : []);
  }
  return (
    <div className="wordtest">
      <h4>Wortliste testen</h4>
      <p className="muted">Die erste Prüfung läuft ohne KI. Schreib einen Satz und schau, ob er hängen bleibt.</p>
      <div className="suggest">
        {examples.map((e) => <button key={e} onClick={() => { setText(e); setHits(null); }}>{e}</button>)}
      </div>
      <div className="row">
        <input value={text} maxLength={1500} onChange={(e) => { setText(e.target.value); setHits(null); }} placeholder="z. B. Das Kollagen hilft gegen Haarausfall." />
        <button className="btn" onClick={check} disabled={!text.trim()}>Prüfen</button>
      </div>
      {hits && (hits.length
        ? <p className="hit">{highlight(text, hits)} <span className="muted">· {hits.map((h) => h.reason).join(", ")}</span></p>
        : <p className="muted">Kein Treffer.</p>)}
    </div>
  );
}

// ---------- removed by the check ----------

const normWords = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** What the checks removed, each with a reason if one is known (code check, word list, AI review). Pure. */
function removedWithReasons(draft: string, c: ComplianceResult): { text: string; reason?: string }[] {
  // Greeting and signature are set by code after the check: compare the bodies only.
  const parts = removedParts(stripFrame(draft), stripFrame(c.final_reply_de));
  const known = [
    ...(c.guard_removed ?? []).map((g) => ({ quote: g.text, reason: g.reason })),
    ...c.review.issues.map((x) => ({ quote: x.quote, reason: `${ISSUE_LABELS[x.category as keyof typeof ISSUE_LABELS] ?? x.category}${x.explanation_de ? `: ${x.explanation_de}` : ""}` })),
  ];
  const reasonFor = (part: string) => {
    const p = normWords(part);
    return known.find((k) => { const q = normWords(k.quote); return q && (p.includes(q) || q.includes(p)); })?.reason;
  };
  const out = parts.map((text) => ({ text, reason: reasonFor(text) }));
  // A facts list removed before the review is not in the AI's draft body comparison when the draft was only that list.
  for (const g of c.guard_removed ?? []) if (!out.some((o) => normWords(o.text).includes(normWords(g.text)) || normWords(g.text).includes(normWords(o.text)))) out.push({ text: g.text, reason: g.reason });
  return out;
}

// ---------- result card ----------

function ResultCard({ v, wordListExamples }: { v: View; wordListExamples: string[] }) {
  if (v.notProcessed) return <div className="card"><p className="muted">{v.notProcessed}. Die KI hat dieses Ticket nicht bearbeitet.</p></div>;

  const final = v.compliance?.final_reply_de ?? "";
  const removed = v.draft && v.compliance ? removedWithReasons(v.draft.reply_de, v.compliance) : [];
  const blocked = v.status === "blocked";

  return (
    <div className="card result">
      {/* 1. Route */}
      {v.routing ? (
        <div className={`route-badge ${ROUTE_CLASS[v.routing.route]}`}>
          <div className="route-name">{v.routing.route}</div>
          <div className="route-reason">{v.routing.reason}</div>
          {v.expected_route && (
            <div className="route-expected">
              Erwartet: {v.expected_route} {v.expected_route === v.routing.route ? "✓" : "✗"}
            </div>
          )}
        </div>
      ) : (
        <div className="route-badge pending"><span className="spinner" /> Route wird bestimmt …</div>
      )}

      {/* 2. Flags */}
      <div className="chips">
        {chipsFor(v).map((c) => <span key={c.label} className={`chip ${c.tone}`}>{c.label}</span>)}
      </div>

      {v.status === "processing" && v.liveSteps && <Progress steps={v.liveSteps} />}

      {/* 3. Reply */}
      {v.compliance && (
        <section>
          <h3>Antwortentwurf</h3>
          {final ? <div className="reply">{final}</div> : <p className="muted">Keine Antwort. Das Team übernimmt.</p>}
        </section>
      )}

      {/* 4. Removed by the check */}
      {v.compliance && (
        <section>
          <h3>Von der Prüfung entfernt</h3>
          {removed.length ? (
            <ul className="removed">{removed.map((r, i) => <li key={i}><s>{r.text}</s>{r.reason && <span className="muted small"> · {r.reason}</span>}</li>)}</ul>
          ) : (
            <p className="muted">Nichts entfernt.</p>
          )}
          {blocked && removed.length > 0 && <p className="muted">Die ganze Antwort wurde gestoppt.</p>}
        </section>
      )}

      {/* 5. Details */}
      <details className="details">
        <summary>Details</summary>
        <dl>
          {v.model && <><dt>Modell</dt><dd>{v.model}</dd></>}
          {v.total_ms !== undefined && (
            <>
              <dt>Zeit</dt>
              <dd>
                {(v.total_ms / 1000).toFixed(1)} s
                {v.steps && <span className="muted"> ({Object.entries(v.steps).map(([k, m]) => `${k} ${(m.ms / 1000).toFixed(1)} s`).join(", ")})</span>}
              </dd>
            </>
          )}
          {v.routing && <><dt>Route entschieden durch</dt><dd>{DECIDED_BY[v.routing.decided_by]}</dd></>}
          <dt>Geprüft</dt>
          <dd>
            <ul className="checks">
              <li>Code-Regeln: {v.routing?.flags.length ? v.routing.flags.join(", ") : "kein Treffer"}</li>
              {v.triage && <li>KI-Einordnung: {v.triage.category}, Sicherheit {Math.round(v.triage.confidence * 100)} %{v.triage.risk_flags.length ? `, Risiken: ${v.triage.risk_flags.join(", ")}` : ""}</li>}
              {v.compliance && <li>Wortliste: {v.compliance.rule_hits_draft.length ? v.compliance.rule_hits_draft.map((h) => `„${h.match}“`).join(", ") : "kein Treffer"}</li>}
              {v.compliance && <li>KI-Prüfung: {v.compliance.review.verdict}{v.compliance.review.issues.length ? `, ${v.compliance.review.issues.length} Hinweis(e)` : ""}</li>}
              {v.compliance && <li>Nur löschen: {v.compliance.remove_only_fallback ? "KI hat Text hinzugefügt. Ihre Version wurde verworfen." : "eingehalten"}</li>}
            </ul>
          </dd>
          {v.status_reasons.length > 0 && (
            <><dt>Warum ein Mensch prüft</dt><dd><ul className="checks">{v.status_reasons.map((r) => <li key={r}>{r}</li>)}</ul></dd></>
          )}
          {v.compliance && v.compliance.review.issues.length > 0 && (
            <>
              <dt>Hinweise der KI-Prüfung</dt>
              <dd><ul className="checks">{v.compliance.review.issues.map((x, i) => <li key={i}>„{x.quote}“ <span className="chip neutral small">{ISSUE_LABELS[x.category as keyof typeof ISSUE_LABELS] ?? x.category}</span> <span className="muted">{x.explanation_de}</span></li>)}</ul></dd>
            </>
          )}
        </dl>
        <WordListTest examples={wordListExamples} />
      </details>
    </div>
  );
}

function TicketBox({ v }: { v: View }) {
  return (
    <div className="ticket">
      <div className="muted small">{v.id} · {v.from}</div>
      <div className="subject">{v.subject}</div>
      <p>{v.body}</p>
    </div>
  );
}

// ---------- tabs ----------

function ExamplesTab({ data }: { data: InboxData }) {
  const [filter, setFilter] = useState<string>("Alle");
  const [selected, setSelected] = useState<string>("");
  const routeOf = (e: InboxData["examples"][number]) => e.result?.routing?.route ?? e.ticket.expected_route ?? "";
  const list = data.examples.filter((e) => filter === "Alle" || routeOf(e) === filter);
  // Always show a ticket: the first one of the current filter, if nothing (valid) is selected.
  const current = list.find((e) => e.ticket.id === selected) ?? list[0];

  return (
    <>
    <p className="muted small tab-note">Gespeicherte Ergebnisse aus dem Testset (Demo-Daten). Shopify-Bestellungen live testen unter Ausprobieren.</p>
    <div className="split">
      <aside>
        <div className="filters">
          {["Alle", ...ROUTES].map((f) => (
            <button key={f} className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>
              {f} <span className="muted">{f === "Alle" ? data.examples.length : data.examples.filter((e) => routeOf(e) === f).length}</span>
            </button>
          ))}
        </div>
        <ul className="list">
          {list.map((e) => (
            <li key={e.ticket.id}>
              <button className={current?.ticket.id === e.ticket.id ? "selected" : ""} onClick={() => setSelected(e.ticket.id)}>
                <span className="muted small">{e.ticket.id}</span>
                <span className="title">{e.ticket.subject}</span>
                <RouteChip route={routeOf(e)} small />
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section>
        {current && <TicketBox v={{ id: current.ticket.id, from: current.ticket.from_email, subject: current.ticket.subject, body: current.ticket.body, status: "processing", status_reasons: [] }} />}
        {current?.result
          ? <ResultCard v={exampleView(current.ticket, current.result)} wordListExamples={data.brand.wordListExamples} />
          : <div className="card"><p className="muted">Für dieses Ticket gibt es noch kein gespeichertes Ergebnis. Starte <code>npm run eval</code>.</p></div>}
      </section>
    </div>
    </>
  );
}

/** Sample message for the fill button: a normal order-status question about the test order. */
const sampleMessage = (orderNumber: string) => `Hallo, wo ist meine Bestellung ${orderNumber}? Ich warte schon ein paar Tage und finde keine Sendungsnummer.`;

function TryTab({ data, onSent }: { data: InboxData; onSent: () => void }) {
  const [email, setEmail] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  async function send() {
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from_email: email.trim(), body: text, subject: text.trim().split(/\s+/).slice(0, 6).join(" ") }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? `Fehler ${res.status}`);
      setText("");
      setSelected(j.ticket_id);
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unbekannter Fehler");
    } finally {
      setSending(false);
    }
  }

  const ticket = data.live.find((t) => t.ticket_id === selected);

  return (
    <div className="split">
      <aside>
        <div className="card form">
          {data.test_order && (
            <div className="test-hint">
              <p className="muted small">Zum Testen mit Shopify: Bestellung {data.test_order.number} mit {data.test_order.email}.</p>
              <button type="button" className="btn small" onClick={() => { setEmail(data.test_order!.email); setText(sampleMessage(data.test_order!.number)); }}>
                Beispiel einfügen
              </button>
            </div>
          )}
          <label>
            Absender-E-Mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={data.test_order?.email ?? "lena.k@example.com"} />
          </label>
          {data.test_order ? null : (
            <p className="muted small">Erfundene Kundinnen: lena.k@example.com hat #100231, mira.s@example.com hat #100245.</p>
          )}
          <label>
            Nachricht
            <textarea value={text} maxLength={data.max_body_chars} onChange={(e) => setText(e.target.value)} placeholder={data.brand.formPlaceholder} />
          </label>
          <button className="btn primary" onClick={send} disabled={sending || text.trim().length < 5}>
            {sending ? <><span className="spinner" /> Wird gesendet</> : "Senden"}
          </button>
          {!data.live_enabled && <p className="muted small">Live-Modus ist aus. Die KI läuft nur mit ENABLE_LIVE=true.</p>}
          {data.inbound_address && <p className="muted small">Oder schreib eine E-Mail an <strong>{data.inbound_address}</strong>.</p>}
          {error && <p className="error">{error}</p>}
        </div>

        <h4 className="list-head">Deine Tickets</h4>
        <ul className="list">
          {data.live_error && <li className="muted small">Live-Tickets können gerade nicht geladen werden.</li>}
          {!data.live_error && !data.live.length && <li className="muted small">Noch keine. Schreib oben dein erstes Ticket.</li>}
          {data.live.map((t) => (
            <li key={t.ticket_id}>
              <button className={selected === t.ticket_id ? "selected" : ""} onClick={() => setSelected(t.ticket_id)}>
                <span className="muted small">{t.from_masked}</span>
                <span className="title">{t.subject}</span>
                {t.status === "processing" ? <span className="spinner" /> : <RouteChip route={detailOf<RouteDecision>(t.steps, "routing")?.route} small />}
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section>
        {ticket ? (
          <>
            <TicketBox v={liveView(ticket, data.model)} />
            <ResultCard v={liveView(ticket, data.model)} wordListExamples={data.brand.wordListExamples} />
          </>
        ) : (
          <div className="card empty">
            <p>Schreib eine Nachricht wie eine Kundin. Nach 20 bis 40 Sekunden siehst du hier die Route, den Antwortentwurf und was die Prüfung entfernt hat.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ResultsTab({ runs, messy }: { runs: TestRun[]; messy: InboxData["messy"] }) {
  const slots = runs.length ? runs : [undefined];
  const ids = [...new Set(runs.flatMap((run) => run.rows.map((r) => r.id)))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  return (
    <div className="results">
      <div className="run-cards">
        {slots.map((run, i) => (
          <div key={i} className="card run">
            <div className="muted small">Lauf {i + 1}</div>
            {run?.repeats ? <RepeatSummary run={run} /> : run ? (
              <>
                <div className="big">{Math.round(run.summary.accuracy * 100)} %</div>
                <div>{run.summary.correct} von {run.summary.tickets} richtig geroutet</div>
                <div>Sendefertig ohne Mensch: <strong>{run.summary.ready_to_send_automation} von {run.summary.automation_tickets}</strong> <span className="muted">Automatisierungs-Tickets</span>{run.summary.reported_ready_to_send_automation !== undefined && <span className="muted small"> (korrigiert, der Lauf meldete {run.summary.reported_ready_to_send_automation})</span>}</div>
                <div className="muted">Median {run.summary.median_seconds.toFixed(1)} s · Ø {run.summary.avg_seconds.toFixed(1)} s · langsamstes {run.summary.slowest_id} {run.summary.max_seconds.toFixed(1)} s</div>
                {run.summary.corrections.map((c) => <div key={c.id} className="muted small correction">Korrektur {c.id}: {c.note}</div>)}
                {run.summary.blocks?.map((b) => <div key={b.name} className="small block-line"><strong>{b.name} ({b.tickets})</strong>, separat, nicht in den Zahlen oben: {b.correct} von {b.tickets} richtig geroutet · sendefertig {b.ready_to_send_automation} von {b.automation_tickets}</div>)}
              </>
            ) : (
              <p className="muted">Noch nicht gelaufen.</p>
            )}
          </div>
        ))}
      </div>

      {ids.length > 0 && (
        <div className="card">
          <table>
            <thead>
              <tr><th>Ticket</th><th>Thema</th><th>Erwartet</th>{runs.map((_, i) => <th key={i}>Lauf {i + 1}</th>)}</tr>
            </thead>
            <tbody>
              {ids.map((id) => {
                const cells = runs.map((run) => run.rows.find((r) => r.id === id));
                const a = cells.find(Boolean);
                return (
                  <tr key={id}>
                    <td>{id}</td>
                    <td>{a?.topic}{a?.block && <div className="muted small">Block {a.block}, separat gezählt</div>}{a?.note && <div className="muted small">{a.note}</div>}</td>
                    <td><RouteChip route={a?.expected} small /></td>
                    {cells.map((r, i) => (
                      <td key={i} className={r && !r.ok ? "wrong" : ""}>
                        {r ? <><RouteChip route={r.actual} small /> {r.ok ? "✓" : "✗"} <span className="muted small">{r.secs.toFixed(0)} s{r.ready ? " · sendefertig" : ""}{r.correction ? <span title={r.correction}> · korrigiert (siehe Lauf-Karte)</span> : ""}{r.varied ? <span className="varied"> · schwankt: {r.varied}</span> : ""}{r.fraud ? " · Betrugsflag" : ""}{r.claims_removed ? " · Wirkaussage entfernt" : ""}</span></> : <span className="muted">offen</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {messy.tickets.length > 0 && <MessySection messy={messy} />}
      <p><Link href="/fixes">Was wir gefunden und behoben haben (FIXES.md) →</Link></p>
    </div>
  );
}

const fmtRange = ([lo, mid, hi]: [number, number, number], f: (n: number) => string = String) =>
  lo === hi ? f(lo) : `${f(lo)} / ${f(mid)} / ${f(hi)}`;

/** A repeated run (e.g. run 8, three times): lowest / median / highest per metric. */
function RepeatSummary({ run }: { run: TestRun }) {
  const x = run.repeats!;
  const s = (n: number) => `${n.toFixed(1)} s`;
  return (
    <>
      <div className="muted small">{x.count} Wiederholungen · niedrigster / Median / höchster Wert</div>
      <div>Richtig geroutet: <strong>{fmtRange(x.correct)}</strong> von {run.summary.tickets}</div>
      <div>Sendefertig ohne Mensch: <strong>{fmtRange(x.ready_to_send_automation)}</strong> von {run.summary.automation_tickets}</div>
      <div className="muted">Median {fmtRange(x.median_seconds, s)} · langsamstes {fmtRange(x.max_seconds, s)} ({x.slowest_ids.join(", ")})</div>
      {x.blocks?.map((b) => (
        <div key={b.name} className="small block-line">
          <strong>{b.name} ({b.tickets})</strong>, separat, nicht in den Zahlen oben: richtig geroutet {fmtRange(b.correct)} von {b.tickets} · sendefertig {fmtRange(b.ready_to_send_automation)} von {b.automation_tickets}
        </div>
      ))}
    </>
  );
}

/** The messy test set, shown apart from the main runs: real-world noise (HTML, forwarded threads, English, "???"). */
function MessySection({ messy }: { messy: InboxData["messy"] }) {
  const run = messy.runs.at(-1);
  return (
    <div className="card messy">
      <h2>Unordentliche Tickets (separat)</h2>
      <p className="muted small">
        {messy.tickets.length} zusätzliche Test-Tickets, wie sie im echten Postfach ankommen: zwei Anliegen in einer Mail, weitergeleitete
        Threads, Englisch, Tippfehler, Wut, Signatur mit Adresse, nur „???“, HTML-Reste. Sie zählen nicht in die Läufe oben.
      </p>
      {run?.repeats ? (
        <div><strong>{run.name.replace("run", "Lauf ").replace("-messy", "")}:</strong> <RepeatSummary run={run} /></div>
      ) : run ? (
        <p>
          <strong>{run.name.replace("run", "Lauf ").replace("-messy", "")}:</strong> {run.summary.correct} von {run.summary.tickets} richtig geroutet ·
          sendefertig {run.summary.ready_to_send_automation} von {run.summary.automation_tickets} Automatisierungs-Tickets · Median {run.summary.median_seconds.toFixed(1)} s ·
          langsamstes {run.summary.slowest_id} {run.summary.max_seconds.toFixed(1)} s
        </p>
      ) : <p className="muted">Noch nicht gelaufen.</p>}
      <table>
        <thead><tr><th>Ticket</th><th>Art</th><th>Erwartet</th><th>Ergebnis</th><th>Antwort-Prüfung</th></tr></thead>
        <tbody>
          {messy.tickets.map(({ ticket, result }) => {
            const row = run?.rows.find((r) => r.id === ticket.id);
            return (
              <tr key={ticket.id}>
                <td className="nowrap">{ticket.id}</td>
                <td>
                  <strong>{ticket.messy_kind}</strong>: {ticket.topic}
                  <details>
                    <summary className="muted small">Ticket und Antwort</summary>
                    <div className="small"><span className="muted">Erwartung:</span> {ticket.why_expected}</div>
                    <pre className="mail">{ticket.body}</pre>
                    {result ? (
                      <>
                        <div className="muted small">{result.routing.reason}</div>
                        <pre className="mail">{result.compliance.final_reply_de || "(keine Antwort)"}</pre>
                      </>
                    ) : <div className="muted small">Kein gespeichertes Ergebnis.</div>}
                  </details>
                </td>
                <td><RouteChip route={ticket.expected_route} small /></td>
                <td className={row && !row.ok ? "wrong" : ""}>
                  {row ? <><RouteChip route={row.actual} small /> {row.ok ? "✓" : "✗"} <span className="muted small">{row.secs.toFixed(0)} s{row.ready ? " · sendefertig" : ""}{row.varied ? ` · schwankt: ${row.varied}` : ""}</span></> : <span className="muted">offen</span>}
                </td>
                <td className="small">{row?.reply_check ? `${row.reply_check.label}: ${row.reply_check.ok ? "ja" : `nein (${row.reply_check.why.join("; ")})`}` : "–"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function AvoidTab({ a }: { a: Avoidance }) {
  return (
    <div className="avoid">
      <AvoidGroups a={a} />
      {a.blocks?.map((b) => (
        <div key={b.name} className="avoid-block">
          <h2>{b.name} ({b.total}), separat</h2>
          <p className="muted small">Zusätzliche Test-Tickets seit Lauf 10. Sie zählen nicht in die {a.avoidable} von {a.total} oben: {b.avoidable} von {b.total} wären vermeidbar.</p>
          <AvoidGroups a={b} headline={false} />
        </div>
      ))}
    </div>
  );
}

function AvoidGroups({ a, headline = true }: { a: Omit<Avoidance, "blocks">; headline?: boolean }) {
  return (
    <>
      {headline && <div className="card">
        <div className="big">{a.avoidable} von {a.total} Tickets wären mit Self-Service vermeidbar.</div>
        <div className="chips">
          {a.levers.filter((l) => l.count > 0).map((l) => (
            <span key={l.lever} className={`chip ${l.lever === "none" ? "neutral" : "ok"}`}>{l.label}: {l.count}</span>
          ))}
        </div>
        <p className="muted small">
          Basis sind {a.total} Test-Tickets, keine echten Zahlen. Mit einem Gorgias-Export würde dieselbe Auswertung auf echten Tickets laufen.
        </p>
      </div>}
      {a.groups.map((g) => (
        <div key={g.group} className="card">
          <div className="group-head">
            <strong>{g.group}</strong>
            <span className="muted small">{g.avoidable} von {g.total} vermeidbar</span>
          </div>
          <table>
            <tbody>
              {g.tickets.map((t) => (
                <tr key={t.id}>
                  <td className="nowrap">{t.id}</td>
                  <td>{t.topic}</td>
                  <td className="nowrap"><span className={`chip ${t.lever === "none" ? "neutral" : "ok"}`}>{LEVER_LABEL[t.lever]}</span></td>
                  <td className="muted small">{t.how}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

// ---------- Wissensdatenbank ----------

const USER_CLASS: Record<User, string> = { Bot: "auto", Team: "team", "Service-Partner": "partner" };

function UsedBy({ users }: { users: User[] }) {
  return <span className="used-by">{users.map((u) => <span key={u} className={`route-chip small ${USER_CLASS[u]}`}>{u}</span>)}</span>;
}

function KnowledgeTab({ k }: { k: Knowledge }) {
  const [query, setQuery] = useState("");
  const [user, setUser] = useState<User | "alle">("alle");
  const [kind, setKind] = useState<"alle" | "fact" | "claim">("alle");
  const pick = <T extends { used_by: User[] }>(list: T[]) => list.filter((e) => (user === "alle" || e.used_by.includes(user)) && matchesQuery(e as never, query));
  const facts = kind === "claim" ? [] : pick(k.facts);
  const claims = kind === "fact" ? [] : pick(k.claims);

  return (
    <div className="knowledge">
      <p className="muted small">
        Dieselben Einträge, die der Bot nutzt, direkt aus seinen Dateien gelesen (keine Kopie): Fakten aus <code>{k.files.facts}</code> (nur die
        mit „Bot“ gehen in den Prompt für Entwurf und Prüfung), Wirkaussagen aus <code>{k.files.claims ?? "–"}</code> (die Claims-Prüfung im Code). „Genutzt von“
        wird aus den Routing-Regeln abgeleitet: Bot = Thema der Route Automatisierung, Service-Partner = Route Service-Partner, Team = immer. Was als UNBEKANNT markiert ist, nennt der Bot nie als Fakt.
      </p>
      <div className="knowledge-filters">
        <input type="search" placeholder="Suchen, z. B. Rückgabe, Kreatin, 21 Tage" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Wissensdatenbank durchsuchen" />
        <select value={user} onChange={(e) => setUser(e.target.value as User | "alle")} aria-label="Genutzt von">
          <option value="alle">Alle Nutzer</option>
          {USERS.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Art">
          <option value="alle">Fakten und Wirkaussagen</option>
          <option value="fact">Nur Fakten</option>
          <option value="claim">Nur Wirkaussagen</option>
        </select>
        <span className="muted small">{facts.length + claims.length} von {k.facts.length + k.claims.length} Einträgen</span>
      </div>

      {kind !== "claim" && (
        <div className="card">
          <h2>Fakten ({facts.length})</h2>
          <table className="knowledge-table">
            <thead><tr><th>Bereich</th><th>Eintrag</th><th>Quelle</th><th>Genutzt von</th></tr></thead>
            <tbody>
              {facts.map((f, i) => (
                <tr key={i} className={f.unknown ? "unknown" : ""}>
                  <td>
                    {f.section}
                    <div className="muted small">Themen: {f.topics.join(", ") || "–"}</div>
                    {f.no_rule_topics.length > 0 && <span className="chip warn" title="Diese Kategorie hat keine Routing-Regel und landet nur über den Fallback bei Service-Partner.">keine klare Regel: {f.no_rule_topics.join(", ")}</span>}
                  </td>
                  <td>{f.text}{f.unknown && <> <span className="chip warn">UNBEKANNT</span></>}</td>
                  <td className="small">{f.source ?? <span className="muted">keine Seite angegeben</span>}</td>
                  <td><UsedBy users={f.used_by} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {kind !== "fact" && k.files.claims && (
        <div className="card">
          <h2>Zugelassene Wirkaussagen ({claims.length})</h2>
          <p className="muted small">Ein Satz über die Wirkung eines Inhaltsstoffs bleibt nur, wenn er einen dieser Wortlaute vollständig enthält. Mit Bedingung: gilt nur, wenn die Bedingung in derselben Antwort steht.</p>
          <table className="knowledge-table">
            <thead><tr><th>Inhaltsstoff</th><th>Wortlaut</th><th>Bedingung</th><th>Quelle</th><th>Genutzt von</th></tr></thead>
            <tbody>
              {claims.map((c, i) => (
                <tr key={i}>
                  <td>{c.ingredient}</td>
                  <td>{c.text}</td>
                  <td className="small">{c.condition ?? <span className="muted">keine</span>}</td>
                  <td className="small">{c.source}{c.footnote ? ` (Fußnote ${c.footnote})` : ""}</td>
                  <td><UsedBy users={c.used_by} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- Gorgias ----------

const FIT_TONE: Record<Fit, string> = { nativ: "ok", "nativ, aber grober": "neutral", "nur über HTTP-Integration": "warn" };

function GorgiasTab({ g }: { g: { note: string; rows: GorgiasRow[] } }) {
  const groups = [...new Set(g.rows.map((r) => r.group))];
  return (
    <div className="gorgias">
      <div className="concept-banner"><strong>{g.note}.</strong> So würde jeder Teil des Agenten in Gorgias abgebildet. Nichts davon ist in einem Gorgias-Konto eingerichtet oder ausprobiert.</div>
      {groups.map((group) => (
        <div className="card" key={group}>
          <h2>{group}</h2>
          <table className="knowledge-table">
            <thead><tr><th>Teil</th><th>Hier im Projekt</th><th>In Gorgias</th><th>Wie</th><th>Abdeckung</th></tr></thead>
            <tbody>
              {g.rows.filter((r) => r.group === group).map((r) => (
                <tr key={r.part}>
                  <td>{r.part}</td>
                  <td className="small"><code>{r.ours}</code></td>
                  <td>{r.gorgias}</td>
                  <td className="small">{r.how}</td>
                  <td><span className={`chip ${FIT_TONE[r.fit]}`}>{r.fit}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

// ---------- Kennzahlen ----------

function Tag({ s }: { s: Source }) {
  return <span className={`chip ${s === "gemessen" ? "ok" : "warn"}`}>{s}</span>;
}

const eur = (n: number) => n.toLocaleString("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: n !== 0 && Math.abs(n) < 0.1 ? 4 : 2 });
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)} %` : "–");

// Example values for the calculator: Annahmen, not HER ONE numbers.
const COST_DEFAULTS: CostInputs = {
  orders_per_month: 10000,
  tickets_per_month: 1000,
  minutes_per_ticket: 6,
  minutes_review: 2,
  hourly_rate_eur: 35,
  price_input_eur_per_mtok: 0.25,
  price_output_eur_per_mtok: 2,
};
const COST_FIELDS: { key: keyof CostInputs; label: string; step: number }[] = [
  { key: "orders_per_month", label: "Bestellungen pro Monat", step: 100 },
  { key: "tickets_per_month", label: "Tickets pro Monat", step: 10 },
  { key: "minutes_per_ticket", label: "Minuten pro Ticket, ein Mensch antwortet allein", step: 0.5 },
  { key: "minutes_review", label: "Minuten, um einen KI-Entwurf zu prüfen und zu senden", step: 0.5 },
  { key: "hourly_rate_eur", label: "Kosten pro Stunde Service (€, inkl. Nebenkosten)", step: 1 },
  { key: "price_input_eur_per_mtok", label: "KI-Preis Input (€ pro 1 Mio. Tokens)", step: 0.05 },
  { key: "price_output_eur_per_mtok", label: "KI-Preis Output (€ pro 1 Mio. Tokens)", step: 0.1 },
];

function MetricsTab({ m }: { m: Metrics }) {
  const [inputs, setInputs] = useState<CostInputs>(COST_DEFAULTS);
  const r = m.resolution;
  const readyShare = r && r.tickets ? r.ready / r.tickets : 0;
  const cost = m.tokens ? serviceCost(inputs, { ready_share: readyShare, avg_input_tokens: m.tokens.avg_input, avg_output_tokens: m.tokens.avg_output }) : null;
  const runLabel = m.run ? `Lauf ${m.run.name.replace("run", "")}, ${m.run.tickets} Test-Tickets, ${m.run.model}${m.run.repeats ? `, Median aus ${m.run.repeats} Wiederholungen` : ""}` : "";

  return (
    <div className="metrics">
      <p className="muted small">
        Jede Zahl ist markiert: <Tag s="gemessen" /> kommt aus dem letzten Testlauf ({runLabel || "noch keiner"}), <Tag s="Annahme" /> ist
        eingetragen oder eine Einschätzung. Die Test-Tickets sind ausgedacht, ihre Mischung ist nicht die echte Mischung bei HER ONE.
      </p>

      <div className="card">
        <h2>Antwortzeit</h2>
        {m.response ? (
          <>
            <div className="big">{m.response.median_s.toFixed(1)} s <span className="muted small">Median pro Ticket</span> <Tag s="gemessen" /></div>
            <p>Durchschnitt {m.response.avg_s.toFixed(1)} s · langsamstes Ticket {m.response.slowest_id} mit {m.response.max_s.toFixed(1)} s <Tag s="gemessen" /></p>
            <p className="muted small">
              Gemessen wird die Zeit, bis der Agent fertig ist (Einordnung, Entwurf, Prüfung). Die Zeit bis die Kundin die Antwort hat, hängt
              bei „Prüfen“-Tickets davon ab, wann ein Mensch drauf schaut. Das misst die Demo nicht.
            </p>
          </>
        ) : <p className="muted">Noch kein Testlauf.</p>}
      </div>

      <div className="card">
        <h2>Lösungsquote</h2>
        {r ? (
          <>
            <div className="big">{r.ready} von {r.tickets} <span className="muted small">({pct(r.ready, r.tickets)}) sendefertig ohne Mensch</span> <Tag s="gemessen" /></div>
            <p>Von den Tickets, die automatisiert werden sollen: {r.ready_auto} von {r.auto_tickets} ({pct(r.ready_auto, r.auto_tickets)}) <Tag s="gemessen" /></p>
            <div className="chips">{r.routes.map((x) => <span key={x.route} className="chip neutral">{x.route}: {x.count}</span>)} <Tag s="gemessen" /></div>
            {m.avoidance && (
              <p>
                Mit Self-Service vermeidbar: {m.avoidance.avoidable} von {m.avoidance.total} Test-Tickets <Tag s="Annahme" />
                <br /><span className="muted small">Pro Ticket eingeschätzt (Tab „Vermeidbare Tickets“), nicht gemessen.</span>
              </p>
            )}
            <p className="muted small">„Sendefertig“ heißt: Route Automatisierung und alle Prüfungen bestanden. Ob die Antwort das Problem der Kundin wirklich löst, zeigt erst eine Antwort von ihr.</p>
          </>
        ) : <p className="muted">Noch kein Testlauf.</p>}
      </div>

      <div className="card">
        <h2>Zufriedenheit</h2>
        <div className="big">In der Demo nicht messbar.</div>
        <p className="muted small">
          Die Demo schickt keine Antwort an echte Kundinnen, also gibt es keine Bewertung und keine Rückfrage, an der man Zufriedenheit
          ablesen könnte. Im Betrieb: kurze Umfrage nach dem Ticket (CSAT) und der Anteil der Tickets, auf die die Kundin noch einmal schreiben muss.
        </p>
      </div>

      <div className="card">
        <h2>Service-Kosten pro Bestellung</h2>
        <p className="muted small">Rechner. Die Felder sind Beispielwerte, keine HER ONE-Zahlen: eigene Zahlen eintragen.</p>
        <div className="cost-grid">
          {COST_FIELDS.map((f) => (
            <label key={f.key}>
              <span>{f.label} <Tag s="Annahme" /></span>
              <input type="number" min={0} step={f.step} value={inputs[f.key]}
                onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value === "" ? 0 : Number(e.target.value) })} />
            </label>
          ))}
        </div>
        {m.tokens ? (
          <p className="small">
            Anteil sendefertig: {pct(r?.ready ?? 0, r?.tickets ?? 0)} <Tag s="gemessen" /> · Tokens pro Ticket: Ø {m.tokens.avg_input.toLocaleString("de-DE")} Input,
            Ø {m.tokens.avg_output.toLocaleString("de-DE")} Output ({m.tokens.tickets} gespeicherte Ergebnisse) <Tag s="gemessen" />
          </p>
        ) : <p className="muted">Keine gespeicherten Token-Zahlen.</p>}
        {cost && (
          <table className="cost-table">
            <tbody>
              <tr><td>KI-Kosten pro Ticket</td><td>{eur(cost.ai_cost_per_ticket)} <Tag s="Annahme" /></td></tr>
              <tr><td>Ohne Agent, pro Bestellung</td><td>{eur(cost.without_agent.per_order)} <span className="muted small">({eur(cost.without_agent.per_month)} im Monat)</span> <Tag s="Annahme" /></td></tr>
              <tr><td>Mit Agent, pro Bestellung</td><td>{eur(cost.with_agent.per_order)} <span className="muted small">({eur(cost.with_agent.per_month)} im Monat, {Math.round(cost.with_agent.human_tickets)} Tickets mit Mensch)</span> <Tag s="Annahme" /></td></tr>
              <tr><td><strong>Differenz pro Bestellung</strong></td><td><strong>{eur(cost.saving_per_order)}</strong> <Tag s="Annahme" /></td></tr>
            </tbody>
          </table>
        )}
        <p className="muted small">
          Formel. Ohne Agent: Tickets × Minuten pro Ticket ÷ 60 × Stundensatz. Mit Agent: Tickets × KI-Kosten pro Ticket + Tickets × (1 − Anteil
          sendefertig) × Prüfminuten ÷ 60 × Stundensatz. KI-Kosten pro Ticket: Input-Tokens ÷ 1 Mio. × Input-Preis + Output-Tokens ÷ 1 Mio. ×
          Output-Preis. Beides geteilt durch Bestellungen pro Monat. Die Ergebnisse sind als Annahme markiert, weil sie von den eingetragenen
          Feldern abhängen; gemessen sind nur Anteil sendefertig und Tokens. Nicht drin: Kosten für Entwicklung, Hosting und Ticketsystem.
          Auch die Preis-Felder sind nur Beispielwerte: den aktuellen Preis des Modells beim Anbieter nachsehen.
        </p>
      </div>


      <div className="card">
        <h2>Übergabequote <span className="muted small">(zusätzlich, nicht in der Stellenanzeige)</span></h2>
        {m.handoff ? (
          <>
            <div className="big">{m.handoff.human} von {m.handoff.tickets} <span className="muted small">({pct(m.handoff.human, m.handoff.tickets)}) an einen Menschen übergeben</span> <Tag s="gemessen" /></div>
            <p>
              Davon {m.handoff.by_route.map((x) => `${x.count} über die Route ${x.route}`).join(", ")} <Tag s="gemessen" /> und {m.handoff.auto_not_ready} mit
              Route Automatisierung, aber von einer Prüfung angehalten <Tag s="gemessen" />
            </p>
            <p className="muted small">
              Übergeben heißt: nicht sendefertig, ein Mensch prüft oder antwortet. Das ist das Gegenstück zur Lösungsquote. Im Testset sollen
              {" "}{m.handoff.expected_human} von {m.handoff.tickets} Tickets zu einem Menschen (Service-Partner oder Team); eine Übergabequote von 0 % wäre also falsch.
            </p>
          </>
        ) : <p className="muted">Noch kein Testlauf.</p>}
      </div>
    </div>
  );
}

// ---------- page ----------

export default function Page() {
  const [data, setData] = useState<InboxData | null>(null);
  const [tab, setTab] = useState<Tab>("examples");
  const [error, setError] = useState(false);

  async function load() {
    try {
      const res = await fetch("/api/inbox");
      setData(await res.json());
      setError(false);
    } catch {
      setError(true);
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Live tickets only change on the "Ausprobieren" tab: poll only there.
  useEffect(() => {
    if (tab !== "try") return;
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, [tab]);

  const exampleCount = useMemo(() => data?.examples.length ?? 0, [data]);

  if (!data) return <main className="page"><p className="muted">{error ? "Die Seite konnte nicht geladen werden." : "Lädt …"}</p></main>;

  return (
    <main className="page">
      <header className="header">
        <h1>Support-Agent für {data.brand.displayName}</h1>
        <p className="muted small">{data.brand.disclaimer}</p>
        <p className="tagline">{data.brand.tagline}</p>
      </header>

      <nav className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "try"} onClick={() => setTab("try")}>Ausprobieren</button>
        <button role="tab" aria-selected={tab === "examples"} onClick={() => setTab("examples")}>Beispiele ({exampleCount})</button>
        <button role="tab" aria-selected={tab === "results"} onClick={() => setTab("results")}>Testergebnisse</button>
        {data.avoidance && <button role="tab" aria-selected={tab === "avoid"} onClick={() => setTab("avoid")}>Vermeidbare Tickets</button>}
        <button role="tab" aria-selected={tab === "knowledge"} onClick={() => setTab("knowledge")}>Wissensdatenbank</button>
        <button role="tab" aria-selected={tab === "gorgias"} onClick={() => setTab("gorgias")}>Gorgias</button>
        <button role="tab" aria-selected={tab === "metrics"} onClick={() => setTab("metrics")}>Kennzahlen</button>
      </nav>

      {tab === "try" && <TryTab data={data} onSent={load} />}
      {tab === "examples" && <ExamplesTab data={data} />}
      {tab === "results" && <ResultsTab runs={data.test_runs} messy={data.messy} />}
      {tab === "avoid" && data.avoidance && <AvoidTab a={data.avoidance} />}
      {tab === "knowledge" && <KnowledgeTab k={data.knowledge} />}
      {tab === "gorgias" && <GorgiasTab g={data.gorgias} />}
      {tab === "metrics" && <MetricsTab m={data.metrics} />}
    </main>
  );
}
