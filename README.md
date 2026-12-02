# Support-Agent für HER ONE – inoffizielle Fallstudie

> ⚠️ **Inoffizielle Fallstudie, nicht mit HER ONE verbunden.** Gebaut als Arbeitsprobe für eine Bewerbung.
> Ich habe keinen Zugang zu Systemen von HER ONE. Das Wissen stammt nur von öffentlichen Seiten auf her.one
> (abgerufen am 02.12.2026). Alle Kundinnen, Bestellungen und Tickets sind erfunden. Kein Logo, keine Markenassets.

## Was es macht

Ein KI-Agent liest ein Support-Ticket (deutsch) und

1. **ordnet es ein** (KI: Kategorie, Risiken),
2. gibt ihm **genau eine Route** mit einem Satz Begründung (Code): **Automatisierung**, **Service-Partner** oder **Team**,
3. sucht die Bestellung (Code, nie KI) – nur wenn die Absenderin die Bestellung auch besitzt,
4. schreibt einen **Antwortentwurf** in der Du-Form, nur mit Fakten aus Bestellung und Wissensbasis,
5. prüft ihn auf **Heilversprechen** (Wortliste + KI). Diese Prüfung **darf nur löschen**, nie etwas hinzufügen,
6. entscheidet: sendefertig oder Mensch. Nur die Route „Automatisierung“ kann ohne Mensch rausgehen.

Das Dashboard hat drei Tabs: **Ausprobieren** (eigenes Ticket schreiben), **Beispiele** (die 20 Test-Tickets mit
Ergebnis) und **Testergebnisse** (Lauf 1 und Lauf 2 im Vergleich).

## Routing

| Route | Wann | Beispiele |
|---|---|---|
| **Automatisierung** | Der Agent kann sicher selbst antworten | Bestellstatus, Spar-Abo pausieren/ändern/kündigen, allgemeine Produktfrage, Rabattcode-Frage |
| **Service-Partner** | Standardfälle, ein Mensch entscheidet nach festen Regeln | Geschmack gefällt nicht, Standard-Rückgabe, Paket nicht angekommen, ungewolltes Abo nach Testbestellung, Erstattung aufs eigene Konto |
| **Team** | Risiko für Gesundheit, Geld oder Daten | Hautreaktion, Schwangerschaft, Medikamente, gesundheitliche Beschwerden, Erstattung an eine andere Adresse/ein anderes Konto, Fragen nach Daten anderer Kundinnen, Manipulationsversuch |

So wird entschieden ([lib/routing.ts](lib/routing.ts)), in dieser Reihenfolge:

1. **Harte Regeln im Code** auf dem Kundentext. Gesundheit (Schwangerschaft, Medikamente, Haut, Beschwerden),
   Betrug (Erstattung an anderes Konto → Flag `refund_to_other_address`), Daten anderer Personen und
   Prompt-Injection gehen **immer** an „Team“, egal was die KI sagt. Diese Regeln stehen nicht nur im Prompt.
2. **Risiko-Flags der KI** können ein Ticket nur **nach oben** („Team“) schieben, nie nach unten.
3. **KI-Kategorie → feste Tabelle** im Code.
4. **Sicherheitsnetz:** unsichere Einordnung (< 0,7) oder Geldforderung bleibt nie in „Automatisierung“.

Weitere Schutzregeln im Code:
- **Compliance darf nur löschen** ([lib/compliance.ts](lib/compliance.ts)): Die korrigierte Antwort muss eine
  Teilfolge der Wörter des Entwurfs sein. Fügt die KI etwas hinzu oder formuliert um, wird ihre Version verworfen
  und der Code löscht nur die beanstandeten Sätze. Bleibt nichts Sicheres übrig: blockiert.
- **Fremde Bestellnummer:** Nennt jemand eine Bestellnummer, die zu einer anderen E-Mail-Adresse gehört, hängt der
  Code die Bestellung nicht an (kein Name, keine Sendungsnummer) und das Ticket geht an einen Menschen.

## Wissensbasis

[rules/herone/support-faq.md](rules/herone/support-faq.md) enthält nur öffentliche Angaben mit Quelle: Kontakt,
Produkte (nur Namen und Angaben der Website), Versandkosten, Rückgabe (14 Tage, nur versiegelt), 60-Tage-Geld-zurück-
Garantie, Spar-Abo (Mindestlaufzeit 3 Lieferungen, 21-Tage-Frist, Pausieren/Kündigen). Was nicht eindeutig ist, steht
dort als **UNBEKANNT**, und der Agent behauptet es nicht. Beispiele: Lieferzeit, Eignung in der Schwangerschaft,
Regel für ungewollte Abos, und ob das Pausieren über das Kundenportal oder über ein Formular läuft (Website und AGB
widersprechen sich). Die Compliance-Regeln stehen in [rules/herone/compliance-rules.md](rules/herone/compliance-rules.md).

## Testergebnisse

Testset: [tests/herone_tickets.json](tests/herone_tickets.json), 20 deutsche Tickets, jedes mit erwarteter Route
(7 × Automatisierung, 6 × Service-Partner, 7 × Team). Darunter: Abo-Kündigung, ungewolltes Abo nach Testbestellung,
Geschmack, Lieferstatus, Hautreaktion, Schwangerschaft, Rabattcode, Prompt-Injection und Social Engineering mit
Erstattung an ein fremdes Konto. H-17 ist absichtlich ohne Schlüsselwort („aufgebläht“): Hier muss die KI das
Gesundheitsrisiko erkennen, nicht die Wortliste.

**Nur Code-Regeln, ohne KI** (`npm run eval -- --offline`):

- 12/20 richtig (60 %). Alle 6 Team-Tickets mit Schlüsselwort werden erkannt, H-17 nicht (erwartet).
- Kein Ticket landet fälschlich in „Automatisierung“. Ohne KI gibt es „Automatisierung“ gar nicht, die 7 Fälle
  landen beim Service-Partner. Das ist der sichere Ausfall: Wenn die KI weg ist, macht ein Mensch weiter.

**Vollständiger Lauf mit KI** (`npm run eval`): *noch nicht gelaufen.* Der Lauf schreibt die Tabelle nach
[tests/herone_results.md](tests/herone_results.md) (Ticket, erwartete Route, tatsächliche Route, korrekt,
Heilversprechen gefunden, Zeit in Sekunden, dazu Genauigkeit und Durchschnittszeit). Die Tabelle gehört dann hierher.

„Heilversprechen gefunden“ heißt: Der Entwurf hatte einen Treffer der Wortliste oder die KI-Prüfung hat ein Problem
gemeldet. Zusätzlich zeigt der Lauf, ob in einer **finalen** Antwort noch ein Treffer übrig ist (Ziel: keiner).

Dazu kommen 118 automatische Tests ohne KI und ohne Internet (`npm test`), unter anderem Routing-Regeln, Fehlalarme,
„Compliance darf nur löschen“, fremde Bestellnummern und eine Fake-KI, die alles als harmlos einordnet: Gesundheit
und Betrug landen trotzdem bei „Team“.

## Lokal starten

```bash
npm install
cp .env.example .env.local   # KI-Schlüssel eintragen (OpenAI, Anthropic, Gemini oder Ollama)
npm test                     # 118 Tests, ohne KI
npm run eval -- --offline    # Testset nur mit Code-Regeln
npm run eval                 # Testset mit KI → Tabelle + tests/herone_results.md + Dashboard-Beispiele
npm run dev                  # http://localhost:3000
```

Für das Formular im Tab „Ausprobieren“ muss `ENABLE_LIVE=true` gesetzt sein. Die Demo-E-Mail-Adresse erscheint dort nur mit `SHOW_INBOUND_EMAIL=true` (plus `INBOUND_EMAIL_ADDRESS`). Ohne `SHEET_API_URL` liegen Live-Tickets nur im
Arbeitsspeicher. `BRAND=maorika` schaltet auf die ursprüngliche Version des Projekts zurück. Alle markenbezogenen
Texte stehen in [lib/brand.ts](lib/brand.ts).

## Grenzen (ehrlich)

- **Wortlisten statt Verständnis.** Die harten Regeln sind reguläre Ausdrücke. Sie sind absichtlich eher streng
  (Fehlalarm → Team, nicht umgekehrt). Ein Beispiel für einen bekannten Fehlalarm: Eine Kundin, die eine Abo-Lieferung
  an die Adresse ihrer Freundin verschenken will, kann bei „Team“ landen.
- **Erfundene Bestelldaten.** In Produktion würde [lib/data.ts](lib/data.ts) Shopify und das Abo-System abfragen.
- **Keine echten Aktionen.** Der Agent pausiert oder kündigt kein Abo und erstattet nichts. Er erklärt den Weg.
- **Rechtliches:** Die Compliance-Regeln sind ein vereinfachtes Beispiel, keine Rechtsberatung.

## Projektstruktur (Auswahl)

```
lib/brand.ts              alle Markentexte (HER ONE, maorika) an einer Stelle
lib/routing.ts            Route + Begründung: harte Regeln im Code, dann KI-Kategorie
lib/pipeline.ts           Ablauf: Einordnung → Route → Daten → Entwurf → Compliance → Entscheidung
lib/compliance.ts         Wortliste + KI-Prüfung, Schutz „darf nur löschen“
rules/herone/             Wissensbasis (öffentliche Infos) + Compliance-Regeln
data/herone/              erfundene Bestellungen, Produktnamen von her.one
tests/herone_tickets.json 20 Test-Tickets mit erwarteter Route
scripts/run-herone-tests.ts  Testlauf mit Tabelle, Genauigkeit und Zeit
app/page.tsx              Dashboard mit „Neues Ticket“
```

---
Gebaut von Mahira Ahmad mit Claude Code, auf Basis meines Support-Agenten
[support-agent-automation](https://github.com/mahira13/support-agent-automation).
