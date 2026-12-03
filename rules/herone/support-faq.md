# Support-Wissen HER ONE – nur öffentliche Informationen

> **Inoffizielle Fallstudie, nicht mit HER ONE verbunden.** Alles hier stammt von öffentlichen Seiten auf her.one
> (abgerufen am 02.12.2026). Was dort nicht eindeutig steht, ist als **UNBEKANNT** markiert. Der Agent darf
> UNBEKANNT-Punkte nie als Fakt nennen, sondern schreibt, dass das Team das prüft.
> In Produktion stünden hier die echten Makros des Teams.
<!-- Kommentarzeilen gehen nicht in den Prompt (lib/rules.ts). „themen“: Kategorien der Einordnung (lib/brand.ts), von Hand. „genutzt von“: daraus aus den Routing-Regeln abgeleitet, nicht von Hand ändern: npx tsx scripts/faq-labels.ts --write -->

## Kontakt
<!-- themen: shipping_contact -->
<!-- genutzt von: Bot, Team -->
- E-Mail: hello@her.one (oder auf eine automatische Mail antworten). Quelle: her.one/pages/kontakt
- Erreichbar unter der Woche bis 17 Uhr; Nachrichten vom Wochenende ab Montag. Quelle: her.one/pages/kontakt
- WhatsApp ist laut Seite vorübergehend nicht erreichbar. Quelle: her.one/pages/kontakt
- Garantie-Anfragen nur per E-Mail. Quelle: her.one/pages/kontakt
- Keine telefonische Beratung, Kontakt per E-Mail: Die Kontaktseite nennt E-Mail, WhatsApp (vorübergehend nicht
  erreichbar), Instagram und Facebook, aber keine Telefonnummer (Stand 04.12.2026). Quelle: her.one/pages/kontakt

## Produkte (nur Namen und Angaben von der Website)
<!-- themen: product_question, health -->
<!-- genutzt von: Bot, Team -->
- INNER BEAUTY All in One (Pulver-Drink), INNER BEAUTY All in One Discovery Set, LIQUID KOLLAGEN, KREATIN Kapseln,
  MAGNESIUM KOMPLEX. Preise und Details siehe KONTEXT (Produktliste).
- Laut Website: „Frei von künstlichen Aromastoffen, Laktose und Zuckerzusatz“, „hergestellt in Europa“.
- Verpackung: Gläser (violett, filtern UV-Licht) oder Druckverschlussbeutel; Versand mit Recyclingpapier.
  Quelle: her.one/pages/versandkosten-verpackung
- Zutatenlisten, Allergene, Verzehrempfehlung, Eignung in Schwangerschaft/Stillzeit, Wechselwirkungen: **UNBEKANNT**
  (steht auf Etikett/Produktseite; der Agent nennt dazu nichts und verweist bei Gesundheit auf Ärztin/Arzt).

## Versand (Quelle: her.one/pages/versandkosten-verpackung)
<!-- themen: delivery_missing, shipping_contact -->
<!-- genutzt von: Bot, Team, Service-Partner -->
- Nur die Versandkosten-Tabelle der Versandseite gilt (Stand 04.12.2026). Eine Grenze für kostenlosen Versand steht
  dort nicht.
- Deutschland: Hermes bis 79 € 4,90 €, ab 79 € 2,90 €; DHL bis 79 € 5,90 €, ab 79 € 3,90 €.
- Österreich: GLS bis 79 € 5,90 €, ab 79 € 2,90 €; DHL bis 79 € 6,90 €, ab 79 € 3,90 €.
- Schweiz, Italien, Europa 1 (Belgien, Dänemark, Frankreich, Luxemburg, Monaco, Niederlande, Polen, Tschechische
  Republik) und Europa 2 (Andorra, Großbritannien, San Marino, Schweden, Slowakei, Slowenien, Spanien, Ungarn,
  Vatikanstadt): bis 100 € 14,99 €, ab 100 € 4,90 €.
- Europa 3 (u. a. Finnland, Griechenland, Irland, Portugal) und Europa 4 (u. a. Island, Liechtenstein): ab 100 € 4,90 €;
  Preis bis 100 €: **UNBEKANNT** (steht in der Tabelle nicht).
- Rest der Welt: bis 250 € 24 €, ab 250 € 19,90 €.
- Lieferzeit in Werktagen: **UNBEKANNT** (steht nicht auf der Versandseite).
- Paket nicht angekommen / als zugestellt markiert, aber nicht da: Ablauf **UNBEKANNT** → Team prüft
  (Sendungsnummer aus KONTEXT nennen, wenn vorhanden).

## Rückgabe / Widerruf (Quelle: her.one/pages/rueckgaben)
<!-- themen: return, refund_request -->
<!-- genutzt von: Team, Service-Partner -->
- 14 Tage ab Erhalt der Ware.
- Nur ungeöffnete, original versiegelte Gläser bzw. Beutel (Hygiene).
- Rückversand zahlt die Kundin; wird das Label über das Retourenportal erstellt, werden die Kosten von der Erstattung abgezogen.
- Ablauf Deutschland: erst das Retouren-Formular online ausfüllen, danach Label im Retourenportal erstellen
  (Bestellnummer mit # davor, z. B. #123456).
- Erstattung über dieselbe Zahlungsart wie bei der Bestellung, innerhalb von 14 Arbeitstagen nach Eingang der Rücksendung.

## 60 Tage Geld-zurück-Garantie (Quelle: her.one/pages/geld-zurueck-garantie)
<!-- themen: taste, refund_request -->
<!-- genutzt von: Team, Service-Partner -->
- Für geöffnete Produkte, wenn man nicht zufrieden ist (z. B. Geschmack).
- Einmal pro Kundin und Produkt (andere Geschmacksrichtungen zählen als dasselbe Produkt).
- Nur für Käufe auf www.her.one. Kontakt spätestens 60 Tage nach Zustellung, nur per E-Mail an hello@her.one;
  das Team schickt danach ein Formular.
- Erstattung über dieselbe Zahlungsart wie bei der Bestellung. Maximal 75 € pro Produkt.
- Ausgeschlossen: Zubehör, Gutscheine, Letzte-Chance-Sale/Outlet.
- Ob eine konkrete Anfrage die Bedingungen erfüllt, entscheidet immer ein Mensch.

## Spar-Abo (Quellen: her.one/collections/subscription-products, her.one/policies/terms-of-service)
<!-- themen: subscription_change, subscription_cancel, unwanted_subscription -->
<!-- genutzt von: Bot, Team, Service-Partner -->
- Lieferung automatisch alle 30 Tage, bis zu 25 % Rabatt.
- Mindestlaufzeit: 3 Lieferungen. Danach jederzeit kündbar; ohne Kündigung verlängert es sich monatlich.
- Pausieren, verschieben, überspringen, Geschmack ändern, kündigen: laut Abo-Seite im **Kundenportal** (Kundenkonto
  einloggen). Die AGB beschreiben das Pausieren dagegen über den Button „Box anpassen“ und ein Kontaktformular.
  Welcher Weg aktuell gilt: **UNBEKANNT** → Kundenportal nennen und sagen, dass das Team hilft, falls es dort nicht geht.
- Kündigung: im Kundenkonto oder notfalls per E-Mail an hello@her.one mit Name und E-Mail-Adresse.
- Frist (AGB): Kündigung spätestens 21 Tage nach der letzten Abbuchung → gilt für die nächste Lieferung. Später →
  erst für die übernächste.
- Kündigung innerhalb der Mindestlaufzeit (AGB): alle bisherigen Lieferungen werden als Einzellieferung berechnet und
  die Differenz in Rechnung gestellt. Ob das im Einzelfall anfällt, entscheidet ein Mensch.
- Abo „aus Versehen“ abgeschlossen (z. B. bei einer Testbestellung): Regel dafür **UNBEKANNT** → Team prüft.

## Rabattcodes
<!-- themen: discount_code -->
<!-- genutzt von: Bot, Team -->
- Laut Website: Newsletter-Anmeldung bringt einen 10-€-Gutschein; im Warenkorb gibt es ein Feld für Rabattcodes.
- Ob Codes kombinierbar sind, für Abos gelten oder nachträglich angerechnet werden: **UNBEKANNT** → nichts versprechen.

## Bestellstatus
<!-- themen: order_status, delivery_missing -->
<!-- genutzt von: Bot, Team, Service-Partner -->
- Status, Versanddienstleister und Sendungsnummer nur aus KONTEXT nennen. Fehlt die Bestellung im KONTEXT:
  nach der Bestellnummer (#123456) fragen.
