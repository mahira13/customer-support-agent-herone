# FIXES

Bugs found while building the HER ONE case study. Newest at the bottom.

## 1. Form tickets did not appear without the Google Sheet

**Problem:** Without `SHEET_API_URL`/`SHEET_API_SECRET`, a ticket sent through the dashboard form got a ticket ID
(`/api/submit` answered 200), but it never appeared in the live list. `/api/inbox` returned an empty list.

**Cause:** `getStore()` in `lib/store.ts` kept the `MemoryStore` in a module-level variable. `next dev` bundles
every API route separately, so `/api/submit` and `/api/inbox` each had their own module instance and their own
empty store. The ticket was written to one store and read from another. This was already in the original project.

**Fix:** The store is now kept on `globalThis` (`__ticketStore`), so all routes in the same process share it.
Checked with `next dev`: submit → ticket appears in `/api/inbox`.

**Still open:** This only helps within one process. On Vercel, function instances do not share memory and can be
restarted at any time, so without the Sheet the live list is still unreliable there. For the deployed demo: set the
Sheet variables, or have the form show the result directly from the `/api/submit` response.

## 2. Order data was attached without checking the sender's email

**Problem:** Anyone who wrote an order number (e.g. "Wo ist #100231?") got that order in the context: customer name,
status, carrier and tracking number. The draft could then tell a stranger another customer's data. This is exactly
the social-engineering pattern in test ticket H-19 (a new email address that claims to be the customer).

**Cause:** `buildContext()` in `lib/data.ts` searched by order number first and took the first match, without
comparing `order.customer_email` with the ticket's `from_email`. This was already in the original project.

**Fix:** An order found by number is only attached if the sender's email matches the order's email. Otherwise
the order is not attached, `context.order_owner_mismatch = true` is set, and `decideStatus()` adds the reason
"Bestellnummer gehört zu einer anderen E-Mail-Adresse – Identität prüfen", so the ticket never goes out
automatically. Test: `tests/herone-pipeline.test.ts` ("fremde Bestellnummer …").
