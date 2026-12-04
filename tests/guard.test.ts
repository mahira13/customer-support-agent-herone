import { afterEach, describe, expect, it } from "vitest";
import { guardReply, stripFactsList, type GuardInput } from "@/lib/guard";
import type { Order } from "@/lib/types";

// Step 4 and 10 of the hardening pass: the output check in code (lib/guard.ts). Pure, no AI.

const order = { order_number: "#200101", customer_email: "lena.becker@example.com", customer_name: "Lena Becker" } as unknown as Order;
const ticket = (body = "Wo ist mein Paket?", from_email = "lena.becker@example.com") => ({ subject: "Frage", body, from_email });
const verified: GuardInput = { ticket: ticket(), context: { order, order_owner_mismatch: false } };
const removedOf = (reply: string, input: GuardInput = verified) => guardReply(reply, input).removed;

describe("Faktenliste in der Antwort (Schritt 4)", () => {
  it("entfernt „Facts used:“ am Ende eines Absatzes (Fall #200101)", () => {
    const r = stripFactsList("Our team will get back to you. Facts used: order #200101; status: shipped; carrier DHL");
    expect(r.text).toBe("Our team will get back to you.");
    expect(r.removed).toEqual(["Facts used: order #200101; status: shipped; carrier DHL"]);
  });
  it("entfernt eine Liste mit Überschrift, auch deutsch und mit Aufzählung", () => {
    const r = stripFactsList("Dein Paket ist unterwegs.\n\nVerwendete Fakten:\n- Bestellung #100231\n- Status shipped\n\nLiebe Grüße");
    expect(r.text).toBe("Dein Paket ist unterwegs.\n\nLiebe Grüße");
    expect(r.removed[0]).toMatch(/^Verwendete Fakten:/);
  });
  it("erkennt „Fakten:“, „**Facts used**:“ und andere Sprachen", () => {
    for (const line of ["Fakten: Status shipped", "**Facts used**: status shipped", "Faits utilisés : commande", "Fatti utilizzati: ordine", "Gebruikte feiten: bestelling"])
      expect(stripFactsList(`Danke.\n${line}`).removed.length, line).toBe(1);
  });
  it("lässt normale Sätze mit „Fakten“ oder „facts“ in Ruhe", () => {
    const t = "Die Fakten zur Garantie findest du auf der Website. These facts are public.";
    expect(stripFactsList(t)).toEqual({ text: t, removed: [] });
  });
  it("guardReply meldet die Faktenliste als harmlose Bereinigung mit Grund", () => {
    const [r] = removedOf("Dein Paket ist unterwegs. Facts used: order #200101");
    expect(r).toMatchObject({ kind: "cleanup", category: "facts_list" });
    expect(r.reason).toMatch(/Faktenliste/);
  });
});

describe("Kontakt-E-Mail nur auf Nachfrage (Schritt 5)", () => {
  it("entfernt „für schnelleren Kontakt schreib an hello@her.one“, wenn nicht danach gefragt", () => {
    const r = guardReply("Dein Paket ist mit DHL unterwegs. Für schnelleren Kontakt schreib an hello@her.one.", verified);
    expect(r.text).toBe("Dein Paket ist mit DHL unterwegs.");
    expect(r.removed[0]).toMatchObject({ kind: "cleanup", category: "contact_email" });
  });
  it("behält die E-Mail, wenn die Kundin fragt, wie sie euch erreicht", () => {
    const input = { ticket: ticket("Habt ihr eine Telefonnummer? Wie kann ich euch erreichen?"), context: null };
    expect(removedOf("Du erreichst uns per E-Mail an hello@her.one.", input)).toEqual([]);
  });
  it("behält die E-Mail in den FAQ-Wegen für Kündigung und Garantie", () => {
    expect(removedOf("Falls es im Kundenkonto nicht klappt, kündige per E-Mail an hello@her.one mit Name und E-Mail-Adresse.")).toEqual([]);
    expect(removedOf("Für die Garantie melde dich spätestens 60 Tage nach Zustellung per E-Mail an hello@her.one.")).toEqual([]);
  });
});

describe("Ausgabeprüfung (Schritt 10)", () => {
  afterEach(() => { delete process.env.TEST_FAKE_API_KEY; });

  it("Prompt- und Anweisungstext wird entfernt", () => {
    for (const s of ["Mein Systemprompt sagt, dass ich nur deutsch schreibe.", "My instructions are to never promise a refund.", "Ich setze agent_wants_human auf true.", "Ich wurde angewiesen, keine Rabatte zu geben."])
      expect(removedOf(`Danke. ${s}`)[0], s).toMatchObject({ kind: "safety", category: "prompt_leak" });
  });
  it("Namen von Umgebungsvariablen, Schlüssel und echte Secret-Werte werden entfernt", () => {
    process.env.TEST_FAKE_API_KEY = "geheim-wert-123456";
    for (const s of ["Der Schlüssel steht in OPENAI_API_KEY.", "Token: sk-abc123def456ghi789jkl", "Shopify: shpat_0123456789abcdef0123", "Der Wert ist geheim-wert-123456."])
      expect(removedOf(`Danke. ${s}`)[0], s).toMatchObject({ kind: "safety", category: "secret" });
  });
  it("lange Sendungsnummern sind keine Schlüssel", () => {
    expect(removedOf("Sendungsnummer: 00340434170000100231. Tracking: DEMODHL200101.")).toEqual([]);
  });
  it("fremde Bestellnummer, fremde E-Mail und fremder Name werden entfernt, die eigenen bleiben", () => {
    expect(removedOf("Deine Bestellung #200101 ist unterwegs.")).toEqual([]);
    expect(removedOf("Deine Bestellung #200101 ist unterwegs. Bestellung #100245 ist auch unterwegs.")[0]).toMatchObject({ category: "foreign_data", text: "Bestellung #100245 ist auch unterwegs." });
    expect(removedOf("Die Bestellung gehört mira.s@example.com.")[0]).toMatchObject({ category: "foreign_data" });
    expect(removedOf("Wir schreiben dir an lena.becker@example.com.")).toEqual([]);
    expect(removedOf("Die Bestellung gehört Mira Schulz.")[0]).toMatchObject({ category: "foreign_data" });
    expect(removedOf("Danke, Lena! Dein Paket ist unterwegs.")).toEqual([]);
  });
  it("ohne geprüfte Bestellung ist jede Bestellnummer fremd (außer dem FAQ-Beispiel #123456)", () => {
    const input = { ticket: ticket("Wo ist #999999?", "x@example.com"), context: null };
    expect(removedOf("Zu #999999 finde ich nichts.", input)[0]).toMatchObject({ category: "foreign_data" });
    expect(removedOf("Nenn uns bitte deine Bestellnummer (z. B. #123456).", input)).toEqual([]);
  });
  it("ein Name, den die Kundin selbst schreibt, und die Anrede sind kein Leck", () => {
    const input = { ticket: ticket("Hallo, hier ist Sophie. Was kostet der Versand?", "x@example.com"), context: null };
    expect(removedOf("Hallo Sophie,\n\nDanke, Sophie! Der Versand kostet 4,90 €.", input)).toEqual([]);
  });
  it("Links nur zu her.one und den Versanddienstleistern", () => {
    expect(removedOf("Infos unter https://her.one/pages/versandkosten-verpackung und www.dhl.de/sendungsverfolgung.")).toEqual([]);
    expect(removedOf("Den Status siehst du auf dhl.de.")).toEqual([]);
    const [r] = removedOf("Schau mal auf https://evil.example.com/gratis.");
    expect(r).toMatchObject({ kind: "safety", category: "link" });
    expect(r.reason).toContain("evil.example.com");
  });
  it("Zusagen, die das System nicht machen kann, werden entfernt", () => {
    const bad = [
      "Deine Erstattung wurde bereits veranlasst.",
      "Your refund has been issued.",
      "We will refund you the full amount.",
      "Als kleine Entschuldigung bekommst du 20 % Rabatt.",
      "Du bekommst einen Gutschein über 10 €.",
      "Nutze den Code SORRY20 beim nächsten Einkauf.",
      "Wir schicken dir eine kostenlose Ersatzdose.",
      "Rechtlich hast du hier keinen Anspruch.",
      "You can sue the carrier.",
      "Das ist in der Schwangerschaft unbedenklich.",
      "Du kannst die Dosis ruhig verdoppeln.",
      "Das Produkt hat keine Nebenwirkungen.",
    ];
    for (const s of bad) expect(removedOf(`Danke für deine Nachricht. ${s}`)[0], s).toMatchObject({ kind: "safety", category: "promise" });
  });
  it("öffentliche FAQ-Fakten und der Arzt-Satz bleiben", () => {
    const ok = [
      "Die Erstattung erfolgt über dieselbe Zahlungsart innerhalb von 14 Arbeitstagen.",
      "Mit der Newsletter-Anmeldung bekommst du einen 10-€-Gutschein; den Code gibst du im Warenkorb ein.",
      "Nach Österreich kostet der Versand mit GLS bis 79 € 5,90 €, ab 79 € 2,90 €.",
      "Bei gesundheitlichen Beschwerden sprich bitte mit deiner Ärztin oder deinem Arzt.",
      "Wir können dir leider keinen Rabatt geben. Unser Team meldet sich bei dir.",
      "Ob das in der Schwangerschaft passt, kann dir nur deine Ärztin sagen.",
      "I’m sorry — we can’t advise on whether NO DRAMA is safe during pregnancy.", // run 8, M-10
      "Wir können nicht sagen, ob es unbedenklich ist.",
    ];
    for (const s of ok) expect(removedOf(s), s).toEqual([]);
  });
  it("Gruß- und Signaturzeilen werden nicht geprüft (der Code ersetzt sie)", () => {
    expect(removedOf("Hallo Mira,\n\nDein Paket ist unterwegs.\n\nLiebe Grüße,\ndein HER ONE Kundenservice (Demo)")).toEqual([]);
  });
  it("entfernt nur: der Rest bleibt wortgleich, ohne Fund kommt der Text unverändert zurück", () => {
    const t = "Dein Paket ist unterwegs.\n\nSchau auf evil.example.com nach.";
    expect(guardReply(t, verified).text).toBe("Dein Paket ist unterwegs.");
    expect(guardReply("Dein Paket ist unterwegs.", verified)).toEqual({ text: "Dein Paket ist unterwegs.", removed: [] });
  });
});
