// Turns the webhook's JSON into the plain fields the rest of the app needs.
// The JSON uses the field names of Postmark's inbound format (FromFull,
// TextBody, HtmlBody, MessageID, Headers, …). We don't use Postmark: our
// Gmail forwarder (apps-script/GmailForwarder.gs) sends this shape. Any other
// sender (e.g. a Gorgias webhook in production) only has to send the same shape.

export type InboundHeader = { Name: string; Value: string };

export type InboundPayload = {
  FromFull?: { Email?: string; Name?: string };
  FromName?: string;
  Subject?: string;
  StrippedTextReply?: string;
  TextBody?: string;
  HtmlBody?: string;
  MessageID?: string;
  Headers?: InboundHeader[];
  Date?: string;
  /** Never read: attachments are ignored (only the text of the email reaches the agent). */
  Attachments?: unknown;
};

export type InboundEmail = {
  fromEmail: string;
  fromName: string;
  subject: string;
  body: string;
  messageId: string;
  receivedAt: string;
  headers: Record<string, string>;
};

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<blockquote[^>]*>[\s\S]*?<\/blockquote>/gi, "\n") // quoted earlier messages
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>|<\/div>|<div[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function headerMap(headers: InboundHeader[] | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const h of headers ?? []) {
    if (h?.Name) map[h.Name.toLowerCase()] = h.Value ?? "";
  }
  return map;
}

// Start of a quoted earlier message: "On Tue, 3 Dec 2026, Lena <x@y> wrote:", "Am 03.12.2026 um 10:00 schrieb …:",
// "-----Original Message-----", "Von: … / From: …" header blocks of Outlook.
const QUOTE_START = /^\s*(on\s.{4,}\swrote:\s*$|am\s.{4,}\sschrieb.*:\s*$|(wrote|schrieb):\s*$|-{2,}\s*(original message|ursprüngliche nachricht|forwarded message|weitergeleitete nachricht)\s*-{2,}|(from|von):\s.+@.+$|_{10,}\s*$)/i;

/** Cuts the quoted reply chain: everything from the first quote header on, and every "> …" line. Pure. */
export function stripQuotedReply(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r/g, "").split("\n")) {
    if (QUOTE_START.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  const body = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return body || text.trim(); // only a quote: keep the text rather than lose the message
}

const looksLikeHtml = (s: string) => /<(html|body|div|p|br|span|table|a)\b[^>]*>/i.test(s);

/** Inbound JSON (Postmark's field names) -> the plain fields the rest of the app needs. */
export function parseInboundEmail(payload: InboundPayload): InboundEmail {
  // Text only: HTML is turned into text, the quoted reply chain is cut, attachments are never read.
  const raw = payload.StrippedTextReply?.trim() || payload.TextBody?.trim() || stripHtml(payload.HtmlBody ?? "");
  const body = stripQuotedReply(looksLikeHtml(raw) ? stripHtml(raw) : raw);
  return {
    fromEmail: payload.FromFull?.Email?.trim().toLowerCase() ?? "",
    fromName: payload.FromFull?.Name?.trim() || payload.FromName?.trim() || "",
    subject: payload.Subject?.trim() ?? "",
    body,
    messageId: payload.MessageID?.trim() ?? "",
    receivedAt: payload.Date ? new Date(payload.Date).toISOString() : new Date().toISOString(),
    headers: headerMap(payload.Headers),
  };
}

const AUTO_SENDER = /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply)@/i;
const BULK_PRECEDENCE = /^(bulk|list|junk)$/i;

/** Returns a short reason to ignore the email, or null if it should be processed. */
export function ignoreReason(email: InboundEmail): string | null {
  const autoSubmitted = email.headers["auto-submitted"];
  if (autoSubmitted && autoSubmitted.toLowerCase() !== "no") return `Auto-Submitted: ${autoSubmitted}`;
  if (email.headers["x-autoreply"]) return "X-Autoreply gesetzt";
  if (email.headers["x-autorespond"]) return "X-Autorespond gesetzt";
  if (BULK_PRECEDENCE.test(email.headers["precedence"] ?? "")) return `Precedence: ${email.headers["precedence"]}`;
  if (AUTO_SENDER.test(email.fromEmail)) return `automatischer Absender: ${email.fromEmail}`;
  if (!email.fromEmail) return "keine Absenderadresse";
  if (!email.body.trim()) return "leerer Text";
  return null;
}
