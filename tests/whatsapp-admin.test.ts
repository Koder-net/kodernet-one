// Tests for the WhatsApp agent admin validation and access rules.
import assert from "node:assert/strict";
import test from "node:test";
import { mayConfigureAgent } from "../lib/whatsapp-agent/access.ts";
import {
  DEFAULT_PAUSE_REASON,
  MAX_STAFF_MESSAGE_CHARS,
  parseConversationAction,
  parsePauseInput,
  parseTestInput,
} from "../lib/whatsapp-agent/admin-input.ts";
import { parseFaqValues } from "../lib/whatsapp-agent/faq-import.ts";

test("only owners, admins and break-glass configure the WhatsApp agent", () => {
  assert.equal(mayConfigureAgent({ id: "1", role: "owner" }), true);
  assert.equal(mayConfigureAgent({ id: "2", role: "admin" }), true);
  assert.equal(mayConfigureAgent({ id: "break-glass", role: "break-glass" }), true);
  assert.equal(mayConfigureAgent({ id: "3", role: "staff" }), false);
});

test("parseConversationAction validates staff replies and simple actions", () => {
  const sent = parseConversationAction({ action: "send", body: "  Hello\u0000\r\n\r\n\r\nHow can I help?  " });
  assert.equal(sent.ok, true);
  if (sent.ok && sent.value.action === "send") {
    assert.equal(sent.value.body, "Hello\n\nHow can I help?");
  }

  for (const action of ["takeover", "return_to_bot", "mute"]) {
    assert.deepEqual(parseConversationAction({ action }), { ok: true, value: { action } });
  }

  assert.equal(parseConversationAction({ action: "send", body: "   " }).ok, false);
  assert.equal(parseConversationAction({ action: "send", body: 5 }).ok, false);
  assert.equal(parseConversationAction({ action: "send", body: "x".repeat(MAX_STAFF_MESSAGE_CHARS + 1) }).ok, false);
  assert.equal(parseConversationAction({ action: "launch_missiles" }).ok, false);
  assert.equal(parseConversationAction(null).ok, false);
});

test("parseConversationAction validates lead status and lead fields", () => {
  assert.deepEqual(parseConversationAction({ action: "set_status", status: "customer" }), {
    ok: true,
    value: { action: "set_status", status: "customer" },
  });
  assert.equal(parseConversationAction({ action: "set_status", status: "vip" }).ok, false);

  const saved = parseConversationAction({
    action: "save_lead",
    fields: {
      business_type: " Grocery ",
      shop_name: "Nimal Stores",
      district: "Colombo",
      lead_summary: "Wants 2 counters",
      notes: "",
    },
  });
  assert.equal(saved.ok, true);
  if (saved.ok && saved.value.action === "save_lead") {
    assert.deepEqual(saved.value.fields, {
      business_type: "Grocery",
      shop_name: "Nimal Stores",
      district: "Colombo",
      lead_summary: "Wants 2 counters",
      notes: "",
    });
  }
  assert.equal(
    parseConversationAction({ action: "save_lead", fields: { notes: "x".repeat(2001) } }).ok,
    false,
  );
  assert.equal(parseConversationAction({ action: "save_lead", fields: { shop_name: 12 } }).ok, false);
  const empty = parseConversationAction({ action: "save_lead" });
  assert.equal(empty.ok, true);
  if (empty.ok && empty.value.action === "save_lead") {
    assert.equal(empty.value.fields.business_type, "");
    assert.equal(empty.value.fields.notes, "");
  }
});

test("parsePauseInput requires a boolean and fills a safe default reason", () => {
  assert.deepEqual(parsePauseInput({ paused: false, reason: "ignored" }), {
    ok: true,
    value: { paused: false, reason: null },
  });
  assert.deepEqual(parsePauseInput({ paused: true }), {
    ok: true,
    value: { paused: true, reason: DEFAULT_PAUSE_REASON },
  });
  const custom = parsePauseInput({ paused: true, reason: "  Provider  outage\nnow " });
  assert.deepEqual(custom, { ok: true, value: { paused: true, reason: "Provider outage now" } });
  assert.equal(parsePauseInput({ paused: "yes" }).ok, false);
  assert.equal(parsePauseInput({ paused: true, reason: 7 }).ok, false);
  assert.equal(parsePauseInput(null).ok, false);
});

test("parseTestInput cleans the message and accepts an optional provider id", () => {
  assert.deepEqual(parseTestInput({ message: "  How much is POS?\n\n" }), {
    ok: true,
    value: { message: "How much is POS?", providerId: null },
  });
  assert.deepEqual(parseTestInput({ message: "Hi", provider_id: "p1" }), {
    ok: true,
    value: { message: "Hi", providerId: "p1" },
  });
  assert.deepEqual(parseTestInput({ message: "Hi", provider_id: "" }), {
    ok: true,
    value: { message: "Hi", providerId: null },
  });
  assert.equal(parseTestInput({ message: "   " }).ok, false);
  assert.equal(parseTestInput({ message: 42 }).ok, false);
  assert.equal(parseTestInput({ message: "Hi", provider_id: 5 }).ok, false);
});

test("parseFaqValues reads columns by header name and reports bad rows", () => {
  const parsed = parseFaqValues([
    ["Kodernet POS Prices"],
    ["Topic", "Question", "Answer", "Language", "Enabled", "Code"],
    ["Warranty", "Is there a warranty?", "Yes, 1 year on hardware.", "English", "yes", "Warranty Q"],
    ["", "", "orphan answer", "", "", ""],
    ["Installation", "Do you install?", "Yes, islandwide.", "Sinhala", "no", ""],
    ["", "Broken", "", "", "", ""],
  ]);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].code, "warranty-q");
  assert.equal(parsed.rows[0].topic, "Warranty");
  assert.equal(parsed.rows[0].language, "en");
  assert.equal(parsed.rows[0].enabled, true);
  assert.equal(parsed.rows[1].language, "si");
  assert.equal(parsed.rows[1].enabled, false);
  assert.equal(parsed.issues.length, 2);
  assert.match(parsed.issues[0].reason, /question is empty/);
  assert.match(parsed.issues[1].reason, /answer is empty/);

  const noHeader = parseFaqValues([["Just", "some", "cells"]]);
  assert.equal(noHeader.rows.length, 0);
  assert.match(noHeader.issues[0].reason, /no header row/);
});
