// Text box on the demo page ("write your own message instead of an email").
// Goes through the exact same intake as the email webhook (same functions,
// same limits) — just with source "web" and the client IP (hashed, never
// stored) standing in for a sender identity.
import { NextResponse } from "next/server";
import { z } from "zod";
import { beginIntake, continueIntake } from "@/lib/intake";
import { runInBackground } from "@/lib/background";
import { allowRequest, RATE_LIMIT_MESSAGE } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
// The agent runs in after() inside this same invocation, so it counts toward this limit.
// Run 1: average 34 s, slowest ticket 53.5 s (close to the old 60 s). 300 s = the Vercel maximum on Hobby with Fluid compute
// (also the default on Pro). On Pro it could go up to 800 s, which the agent does not need.
export const maxDuration = 300;

const Body = z.object({
  subject: z.string().max(300).optional(),
  from_email: z.string().trim().email().max(200).optional().or(z.literal("")),
  // Longer texts are cut in beginIntake (LIVE_BODY_MAX_CHARS, default 4000) with a note; this only stops huge payloads.
  body: z.string().min(1).max(20000),
});

function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

export async function POST(req: Request) {
  // 10 requests per 10 minutes per IP (lib/rate-limit.ts), before anything is parsed or stored.
  if (!allowRequest(clientIp(req))) return NextResponse.json({ error: RATE_LIMIT_MESSAGE }, { status: 429 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bitte gib eine gültige E-Mail und einen Text ein." }, { status: 400 });

  let begun;
  try {
    begun = await beginIntake({
      source: "web",
      senderId: clientIp(req),
      subject: parsed.data.subject?.trim() || "Testanfrage über das Formular",
      body: parsed.data.body.trim(),
      fromEmail: parsed.data.from_email || undefined,
    });
  } catch (err) {
    console.error("[submit] Speicher nicht erreichbar:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Gerade nicht möglich. Bitte in einer Minute noch einmal versuchen." }, { status: 503 });
  }

  const { ticket_id, ticket } = begun;
  if (ticket) {
    const bg = runInBackground(() => continueIntake(ticket_id, ticket));
    if (bg) await bg; // only happens outside a real request scope (tests)
  }

  return NextResponse.json({ ticket_id });
}
