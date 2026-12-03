"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { AgentResult, ComplianceResult, Context, Draft, FinalStatus, RuleHit, StepMeta, Ticket, Triage } from "@/lib/types";
import type { StoredStep, StoredTicket } from "@/lib/store";
import type { RouteDecision } from "@/lib/routing";
import type { Avoidance, Lever, TestRun } from "@/app/api/inbox/route";
import { ISSUE_LABELS } from "@/lib/types";
import { removedParts } from "@/lib/removed";

// ---------- data from /api/inbox ----------

type InboxData = {
  brand: { displayName: string; disclaimer: string; tagline: string; formPlaceholder: string; wordListExamples: string[] };
  live: StoredTicket[];
  live_error: boolean;
  examples: { ticket: Ticket; result: AgentResult | null }[];
  test_runs: TestRun[];
  avoidance: Avoidance | null;
  inbound_address: string | null;
  model: string;
  live_enabled: boolean;
  max_body_chars: number;
};

type Tab = "try" | "examples" | "results" | "avoid";
const ROUTES = ["Automatisierung", "Service-Partner", "Team"] as const;
const LEVER_LABEL: Record<Lever, string> = {
  tracking: "Tracking-Link in der Versandmail",
  portal: "Self-Service im Abo-Portal",
  purchase_choice: "Klare Wahl Einmalkauf/Abo beim Kauf",
  checkout_discount: "Rabattfeld im Checkout gut sichtbar",
  faq: "FAQ",
  product_page: "Klarere Produktseite",
  none: "Nicht vermeidbar",
};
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
  const decision = detailOf<{ reasons: string[] }>(t.steps, "decision");
  const received = t.steps.find((s) => s.step === "received");
  return {
    id: t.ticket_id, from: t.from_masked, subject: t.subject, body: t.body,
    routing: detailOf<RouteDecision>(t.steps, "routing"), triage,
    context: detailOf<Context>(t.steps, "context"), draft: detailOf<Draft>(t.steps, "draft"),
    compliance: detailOf<ComplianceResult>(t.steps, "compliance"),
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

// ---------- result card ----------

function ResultCard({ v, wordListExamples }: { v: View; wordListExamples: string[] }) {
  if (v.notProcessed) return <div className="card"><p className="muted">{v.notProcessed}. Die KI hat dieses Ticket nicht bearbeitet.</p></div>;

  const final = v.compliance?.final_reply_de ?? "";
  const removed = v.draft && v.compliance ? removedParts(v.draft.reply_de, final) : [];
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
            <ul className="removed">{removed.map((r, i) => <li key={i}><s>{r}</s></li>)}</ul>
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
  );
}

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
          <label>
            Absender-E-Mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="lena.k@example.com" />
          </label>
          <p className="muted small">Erfundene Kundinnen: lena.k@example.com hat #100231, mira.s@example.com hat #100245.</p>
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

function ResultsTab({ runs }: { runs: TestRun[] }) {
  const slots = runs.length ? runs : [undefined];
  const ids = [...new Set(runs.flatMap((run) => run.rows.map((r) => r.id)))].sort((a, b) => a.localeCompare(b, "de", { numeric: true }));
  return (
    <div className="results">
      <div className="run-cards">
        {slots.map((run, i) => (
          <div key={i} className="card run">
            <div className="muted small">Lauf {i + 1}</div>
            {run ? (
              <>
                <div className="big">{Math.round(run.summary.accuracy * 100)} %</div>
                <div>{run.summary.correct} von {run.summary.tickets} richtig geroutet</div>
                <div>Sendefertig ohne Mensch: <strong>{run.summary.ready_to_send_automation} von {run.summary.automation_tickets}</strong> <span className="muted">Automatisierungs-Tickets</span></div>
                <div className="muted">Median {run.summary.median_seconds.toFixed(1)} s · Ø {run.summary.avg_seconds.toFixed(1)} s · langsamstes {run.summary.slowest_id} {run.summary.max_seconds.toFixed(1)} s</div>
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
                    <td>{a?.topic}{a?.note && <div className="muted small">{a.note}</div>}</td>
                    <td><RouteChip route={a?.expected} small /></td>
                    {cells.map((r, i) => (
                      <td key={i} className={r && !r.ok ? "wrong" : ""}>
                        {r ? <><RouteChip route={r.actual} small /> {r.ok ? "✓" : "✗"} <span className="muted small">{r.secs.toFixed(0)} s{r.ready ? " · sendefertig" : ""}{r.fraud ? " · Betrugsflag" : ""}{r.claims_removed ? " · Wirkaussage entfernt" : ""}</span></> : <span className="muted">offen</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p><Link href="/fixes">Was wir gefunden und behoben haben (FIXES.md) →</Link></p>
    </div>
  );
}

function AvoidTab({ a }: { a: Avoidance }) {
  return (
    <div className="avoid">
      <div className="card">
        <div className="big">{a.avoidable} von {a.total} Tickets wären mit Self-Service vermeidbar.</div>
        <div className="chips">
          {a.levers.filter((l) => l.count > 0).map((l) => (
            <span key={l.lever} className={`chip ${l.lever === "none" ? "neutral" : "ok"}`}>{l.label}: {l.count}</span>
          ))}
        </div>
        <p className="muted small">
          Basis sind {a.total} Test-Tickets, keine echten Zahlen. Mit einem Gorgias-Export würde dieselbe Auswertung auf echten Tickets laufen.
        </p>
      </div>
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
      </nav>

      {tab === "try" && <TryTab data={data} onSent={load} />}
      {tab === "examples" && <ExamplesTab data={data} />}
      {tab === "results" && <ResultsTab runs={data.test_runs} />}
      {tab === "avoid" && data.avoidance && <AvoidTab a={data.avoidance} />}
    </main>
  );
}
