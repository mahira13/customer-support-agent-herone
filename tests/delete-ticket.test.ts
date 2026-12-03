import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getStore, MemoryStore, resetStore } from "@/lib/store";

const input = (ticket_id: string) => ({
  ticket_id, received_at: "2026-12-03T10:00:00Z", source: "web", from_masked: "", subject: "Test", body: "Test",
  status: "processing", route_to: "", final_reply: "", sender_hash: "", message_id: "",
});

describe("deleteTicket", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetStore();
  });

  it("MemoryStore: Probelauf zählt nur, --confirm löscht Ticket und Schritte, andere bleiben", async () => {
    const s = new MemoryStore();
    await s.createTicket(input("WEB-AAA-1") as never);
    await s.createTicket(input("WEB-BBB-2") as never);
    await s.addStep("WEB-AAA-1", "triage", "done", "x");
    await s.addStep("WEB-AAA-1", "draft", "done", "x");
    expect(await s.deleteTicket("WEB-AAA-1", true)).toEqual({ tickets: 1, steps: 2 });
    expect((await s.listRecent(10)).length).toBe(2);
    expect(await s.deleteTicket("WEB-AAA-1", false)).toEqual({ tickets: 1, steps: 2 });
    expect((await s.listRecent(10)).map((t) => t.ticket_id)).toEqual(["WEB-BBB-2"]);
    expect(await s.deleteTicket("WEB-GIBT-ES-NICHT", false)).toEqual({ tickets: 0, steps: 0 });
  });

  it("SheetStore: schickt action deleteTicket mit Secret, ID und dry_run; leere ID ohne Aufruf abgelehnt", async () => {
    vi.stubEnv("SHEET_API_URL", "https://script.example/exec");
    vi.stubEnv("SHEET_API_SECRET", "test-secret");
    resetStore();
    const fetch = vi.fn(async () => new Response(JSON.stringify({ ok: true, tickets: 1, steps: 11 }), { status: 200 }));
    vi.stubGlobal("fetch", fetch);
    const store = getStore();
    expect(await store.deleteTicket("WEB-MX7MMJAM-VNMN", true)).toEqual({ tickets: 1, steps: 11 });
    const body = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body).toEqual({ secret: "test-secret", action: "deleteTicket", ticket_id: "WEB-MX7MMJAM-VNMN", dry_run: true });
    await expect(store.deleteTicket("  ", false)).rejects.toThrow("ticket_id fehlt");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("Code.gs: deleteTicket steht hinter der Secret-Prüfung, vergleicht die ID exakt und kennt dry_run", () => {
    const gs = fs.readFileSync("apps-script/Code.gs", "utf8");
    const post = gs.slice(gs.indexOf("function doPost("));
    expect(post.indexOf("Falsches Secret")).toBeLessThan(post.indexOf('case "deleteTicket"'));
    expect(gs).toContain('if (!id) return errorOutput_("ticket_id fehlt.");');
    expect(gs).toContain("String(values[i][0]) === id");
    expect(gs).toContain("var dryRun = body.dry_run === true;");
  });
});
