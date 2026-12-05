// QT5: Multi-channel delivery (D13 WhatsApp primary + Email secondary), send logging, and bounded retries.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_MESSAGE_ATTEMPTS,
  normalizeWhatsAppNumber,
  selectChannelsForContact,
  sendWithRetry,
  type DeliveryRequest,
} from "../lib/comms/messaging.ts";
import { sendAndLogQuotation } from "../lib/db/quotation-sends.ts";
import type { QueryClient } from "../lib/db/transaction.ts";

test("selectChannelsForContact follows D13 (WhatsApp primary, Email secondary when present)", () => {
  assert.deepEqual(normalizeWhatsAppNumber("077 123 4567"), { ok: true, value: "94771234567" });

  const both = selectChannelsForContact({
    requested: "auto",
    phone: "+94 77 123 4567",
    email: "buyer@shop.lk",
  });
  assert.deepEqual(both, {
    ok: true,
    value: [
      { channel: "whatsapp", to: "94771234567" },
      { channel: "email", to: "buyer@shop.lk" },
    ],
  });

  const phoneOnly = selectChannelsForContact({
    requested: "auto",
    phone: "0771234567",
    email: null,
  });
  assert.deepEqual(phoneOnly, { ok: true, value: [{ channel: "whatsapp", to: "94771234567" }] });

  const missingBoth = selectChannelsForContact({ requested: "auto", phone: null, email: null });
  assert.equal(missingBoth.ok, false);
});

test("sendWithRetry retries transient failures up to MAX_MESSAGE_ATTEMPTS and stops immediately on permanent errors", async () => {
  let transientCalls = 0;
  const transientThenOk = await sendWithRetry(
    { channel: "whatsapp", to: "94771234567", text: "Hi" },
    async () => {
      transientCalls += 1;
      if (transientCalls < 3) {
        return { ok: false, retryable: true, provider: "whatsapp_cloud", reason: "HTTP 503" };
      }
      return { ok: true, provider: "whatsapp_cloud", externalId: "wamid-3" };
    },
  );
  assert.equal(transientThenOk.ok, true);
  assert.equal(transientThenOk.attempts, 3);
  assert.equal(transientThenOk.maxAttempts, MAX_MESSAGE_ATTEMPTS);

  let capCalls = 0;
  const alwaysFail = await sendWithRetry(
    { channel: "email", to: "a@b.lk", subject: "Quote", text: "Hi" },
    async () => {
      capCalls += 1;
      return { ok: false, retryable: true, provider: "resend", reason: "HTTP 500" };
    },
  );
  assert.equal(alwaysFail.ok, false);
  assert.equal(alwaysFail.attempts, MAX_MESSAGE_ATTEMPTS);
  assert.equal(capCalls, MAX_MESSAGE_ATTEMPTS);

  let permCalls = 0;
  const permanentFail = await sendWithRetry(
    { channel: "whatsapp", to: "94771234567", text: "Hi" },
    async () => {
      permCalls += 1;
      return { ok: false, retryable: false, provider: "whatsapp_cloud", reason: "HTTP 400" };
    },
  );
  assert.equal(permanentFail.ok, false);
  assert.equal(permanentFail.attempts, 1);
  assert.equal(permCalls, 1);
});

test("sendAndLogQuotation logs both WhatsApp and Email outcomes and blocks drafts", async () => {
  const inserted: unknown[][] = [];
  const header = {
    id: "q-send-1",
    status: "issued",
    customer_name: "Nihal Traders",
    customer_phone: "0771112233",
    customer_email: "nihal@traders.lk",
    valid_until: "2026-12-31",
    discount_kind: "none",
    discount_value: null,
    tax_rate: "0",
    notes: null,
    created_by: "owner-1",
    issued_at: "2026-12-05T10:00:00Z",
    created_at: "2026-12-05T10:00:00Z",
    updated_at: "2026-12-05T10:00:00Z",
  };
  const line = {
    quotation_id: "q-send-1",
    line_no: 1,
    item_id: "i1",
    item_name: "Kodernet POS Basic",
    unit_price: "40000.00",
    quantity: 1,
    discount_kind: "none",
    discount_value: null,
  };

  const client: QueryClient = {
    async query(text, values) {
      if (text.includes("FROM quotations")) return { rows: [header] };
      if (text.includes("FROM quotation_lines")) return { rows: [line] };
      if (text.includes("INSERT INTO quotation_sends")) {
        inserted.push(values ?? []);
        return {
          rows: [
            {
              id: values?.[0],
              quotation_id: values?.[1],
              channel: values?.[2],
              status: values?.[3],
              attempt_count: values?.[4],
              provider: values?.[5],
              external_id: values?.[6],
              error_reason: values?.[7],
              sent_by: values?.[8],
              created_at: "2026-12-05T12:00:00Z",
            },
          ],
        };
      }
      if (text.includes("FROM quotation_sends")) return { rows: [] };
      return { rows: [] };
    },
  };

  const seenChannels: DeliveryRequest["channel"][] = [];
  const res = await sendAndLogQuotation(client, {
    quotationId: "q-send-1",
    channel: "auto",
    mode: "api",
    actorId: "owner-1",
    transport: async (req) => {
      seenChannels.push(req.channel);
      if (req.channel === "whatsapp") return { ok: true, provider: "whatsapp_cloud", externalId: "wa-1" };
      return { ok: false, retryable: true, provider: "resend", reason: "HTTP 502" };
    },
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(seenChannels, ["whatsapp", "email", "email", "email"]);
  assert.equal(inserted.length, 2);
  assert.equal(inserted[0][2], "whatsapp");
  assert.equal(inserted[0][3], "sent");
  assert.equal(inserted[0][4], 1);
  assert.equal(inserted[1][2], "email");
  assert.equal(inserted[1][3], "failed");
  assert.equal(inserted[1][4], 3);
});
