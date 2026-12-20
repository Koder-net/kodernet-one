// Tests for the pure WhatsApp sales-agent modules.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCatalogContext, catalogContextToPrompt } from "../lib/whatsapp-agent/catalog.ts";
import {
  checkPriceGuardrails,
  createApprovedPriceSet,
  extractCurrencyAmounts,
  humanHandoffReply,
  normalizeLanguage,
  parseAgentOutput,
  wantsHuman,
  wantsStart,
  wantsStop,
} from "../lib/whatsapp-agent/guardrails.ts";
import { chatCompletion } from "../lib/whatsapp-agent/llm.ts";
import { parseFaqValues } from "../lib/whatsapp-agent/faq-import.ts";
import { normalizeWhatsappNumber, displayNumber, phoneFromJid, isIgnoredJid, jidForNumber } from "../lib/whatsapp-agent/phone.ts";
import { buildMessages, buildSystemPrompt, cleanIncoming, formatColomboNow } from "../lib/whatsapp-agent/prompt.ts";
import { parseProviderInput, toPublicProvider, temperatureFromDb } from "../lib/whatsapp-agent/providers.ts";
import { generateWithFallback, type RouterProvider } from "../lib/whatsapp-agent/router.ts";
import { DEFAULT_SETTINGS, defaultSettings, parseSettings } from "../lib/whatsapp-agent/settings.ts";
import { encryptAgentSecret, decryptAgentSecret, keyHint, resetWhatsappAgentKeyCache } from "../lib/whatsapp-agent/crypto.ts";
import {
  SALES_BENCHMARK,
  approvedSetForCatalog,
  evaluateBenchmarkCase,
  summarizeBenchmark,
} from "../lib/whatsapp-agent/benchmark.ts";
import type { AgentOutput, CatalogContext, CustomerProfile } from "../lib/whatsapp-agent/types.ts";

const PROFILE: CustomerProfile = {
  push_name: "Nimal",
  business_type: null,
  shop_name: null,
  district: null,
  lead_status: "new",
  lead_summary: "",
  language: null,
};

const FAQ = {
  code: "installation",
  topic: "Installation",
  question: "Do you install the POS?",
  answer: "Yes. The team arranges installation after purchase. Delivery is free within Colombo.",
  language: "en",
};

function sampleContext(): CatalogContext {
  return buildCatalogContext(
    [
      {
        id: "s1",
        code: "pro-online",
        kind: "software",
        name: "Kodernet Pro Online",
        item_condition: null,
        description: "Cloud POS for growing shops.",
        price: "40000.00",
        features: [{ feature: "Multi-counter", includes: "Up to 5 counters" }],
      },
      {
        id: "h1",
        code: "printer-80",
        kind: "hardware",
        name: "80mm Thermal Printer",
        item_condition: "new",
        description: "Receipt printer",
        price: "18500.50",
        features: [],
      },
    ],
    [
      {
        id: "p1",
        code: "pkg-grocery",
        name: "Grocery starter",
        description: "Bundle for a small grocery.",
        price: "65000.00",
        items: [{ name: "Kodernet Pro Online", quantity: 1 }],
      },
    ],
    [FAQ],
  );
}

test("phone normalization, JIDs and display", () => {
  assert.deepEqual(normalizeWhatsappNumber("0771234567"), { ok: true, digits: "94771234567" });
  assert.deepEqual(normalizeWhatsappNumber("+94 77 123 4567"), { ok: true, digits: "94771234567" });
  assert.deepEqual(normalizeWhatsappNumber("94771234567@s.whatsapp.net"), { ok: true, digits: "94771234567" });
  assert.equal(normalizeWhatsappNumber("12345").ok, false);
  assert.equal(normalizeWhatsappNumber("abc").ok, false);
  assert.equal(phoneFromJid("94771234567@s.whatsapp.net"), "94771234567");
  assert.equal(phoneFromJid("12345@lid"), null);
  assert.equal(isIgnoredJid("120363000000000000@g.us"), true);
  assert.equal(isIgnoredJid("status@broadcast"), true);
  assert.equal(isIgnoredJid("94771234567@s.whatsapp.net"), false);
  assert.equal(jidForNumber("94771234567"), "94771234567@s.whatsapp.net");
  assert.equal(displayNumber("94771234567"), "+94 77 123 4567");
  assert.equal(displayNumber(null), "—");
});

test("currency extraction finds rupee amounts in several forms", () => {
  const amounts = extractCurrencyAmounts("Pro Online is Rs. 40,000 and the printer is LKR 18,500.50. රු. 12,000 or 5000/=.");
  assert.deepEqual(
    amounts.map((a) => a.cents.toString()),
    ["4000000", "1850050", "1200000", "500000"],
  );
});

test("price guardrail accepts approved amounts and rejects invented ones", () => {
  const approved = createApprovedPriceSet([BigInt(4000000), BigInt(1850050)]);
  assert.deepEqual(checkPriceGuardrails("Pro Online is Rs. 40,000 and the printer Rs. 18,500.50.", approved), { ok: true });
  const bad = checkPriceGuardrails("Pro Online plus printer total is Rs. 58,500.", approved);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.reason, "price_not_approved");
  // Amounts without a rupee marker are not treated as prices (months, counters, times).
  assert.deepEqual(checkPriceGuardrails("It handles 2 counters and works for 12 months.", approved), { ok: true });
});

test("agent output parser handles valid, fenced, long and malformed output", () => {
  const output = JSON.stringify({
    reply: "Kodernet Pro Online is Rs. 40,000.",
    language: "SI",
    handoff: false,
    hot_lead: true,
    hot_reason: "Wants to buy",
    lead: { business_type: "grocery", shop_name: "Nimal Stores", district: "Kandy", summary: "Grocery in Kandy" },
  });
  const parsed = parseAgentOutput(output, { maxReplyChars: 900 });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.language, "si");
    assert.equal(parsed.value.hot_lead, true);
    assert.equal(parsed.value.lead.district, "Kandy");
  }

  const fenced = parseAgentOutput("```json\n" + output + "\n```", { maxReplyChars: 900 });
  assert.equal(fenced.ok, true);

  assert.deepEqual(parseAgentOutput("not json", { maxReplyChars: 900 }), { ok: false, reason: "invalid_json" });
  assert.equal(parseAgentOutput('{"reply":"","language":"en"}', { maxReplyChars: 900 }).ok, false);
  assert.equal(parseAgentOutput('{"reply":"hello","language":"en"}', { maxReplyChars: 900 }).ok, true);

  const long = parseAgentOutput(
    JSON.stringify({ reply: "First sentence here. Another sentence that should be dropped. " + "More words follow here. ", language: "en" }),
    { maxReplyChars: 100 },
  );
  assert.equal(long.ok, true);
  if (long.ok) assert.ok(long.value.reply.length <= 100);
  const absurd = parseAgentOutput(
    JSON.stringify({ reply: "x".repeat(1000), language: "en" }),
    { maxReplyChars: 100 },
  );
  assert.deepEqual(absurd, { ok: false, reason: "reply_too_long" });
  assert.equal(normalizeLanguage("fr"), "other");
});

test("human, stop and start intents", () => {
  assert.equal(wantsHuman("Can I talk to a real person?"), true);
  assert.equal(wantsHuman("Call me please"), true);
  assert.equal(wantsHuman("What packages do you have?"), false);
  assert.equal(wantsStop("STOP"), true);
  assert.equal(wantsStop("please don't message me"), true);
  assert.equal(wantsStop("stop"), true);
  assert.equal(wantsStop("don't stop selling"), false);
  assert.equal(wantsStart("start"), true);
  assert.equal(wantsStart("start the invoice"), false);
  assert.ok(humanHandoffReply(DEFAULT_SETTINGS).length > 0);
});

test("settings parsing fills defaults and validates fields", () => {
  const empty = parseSettings({});
  assert.equal(empty.ok, true);
  if (empty.ok) assert.deepEqual(empty.value, defaultSettings());

  const parsed = parseSettings({
    agent_name: "Kodernet Sales",
    alert_whatsapp_number: "077 123 4567",
    max_reply_chars: 500,
    history_messages: 8,
    max_ai_replies_per_day: 20,
    alert_on_hot_leads: false,
  });
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.alert_whatsapp_number, "94771234567");
    assert.equal(parsed.value.max_reply_chars, 500);
    assert.equal(parsed.value.alert_on_hot_leads, false);
    assert.equal(parsed.value.persona, DEFAULT_SETTINGS.persona);
  }
  assert.equal(parseSettings({ max_reply_chars: 50 }).ok, false);
  assert.equal(parseSettings({ alert_whatsapp_number: "123" }).ok, false);
  assert.equal(parseSettings({ agent_name: "" }).ok, false);
  assert.equal(parseSettings({ alert_on_hot_leads: "yes" }).ok, false);
});

test("provider input validation and public projection", () => {
  const bad = parseProviderInput(
    { name: "Groq", preset: "groq", base_url: "http://api.groq.com/openai/v1", model: "m", api_key: "12345678" },
    { requireKey: true },
  );
  assert.equal(bad.ok, false);

  const ok = parseProviderInput(
    {
      name: "Groq",
      preset: "groq",
      base_url: "https://api.groq.com/openai/v1/",
      model: "llama-3.3-70b-versatile",
      api_key: "gsk_test_secret_key",
      temperature: 0.25,
    },
    { requireKey: true },
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.provider.base_url, "https://api.groq.com/openai/v1");
    assert.equal(ok.provider.rpm_limit, 8);
    assert.equal(ok.provider.daily_limit, 200);
  }
  assert.equal(
    parseProviderInput({ name: "Groq", preset: "groq", base_url: "https://x.test/v1", model: "m" }, { requireKey: true }).ok,
    false,
  );
  assert.equal(
    parseProviderInput({ name: "X", preset: "custom", base_url: "https://x.test/v1", model: "m", api_key: "" }, { requireKey: false }).ok,
    true,
  );

  const view = toPublicProvider({
    id: "p1",
    name: "Groq",
    preset: "groq",
    base_url: "https://api.groq.com/openai/v1",
    model: "m",
    api_key_ciphertext: "v1:x:y:z",
    api_key_hint: "…_key",
    enabled: true,
    position: 10,
    rpm_limit: 8,
    daily_limit: 200,
    timeout_ms: 30000,
    temperature: "0.25",
    last_ok_at: null,
    last_error_at: null,
    last_error: null,
    created_at: new Date("2026-12-21T00:00:00Z"),
    updated_at: "2026-12-21T00:00:00Z",
  });
  assert.equal(view.has_key, true);
  assert.equal(view.temperature, 0.25);
  assert.equal("api_key_ciphertext" in view, false);
  assert.equal(temperatureFromDb("0.3"), 0.3);
  assert.equal(temperatureFromDb("oops"), 0.3);
});

test("secret encryption roundtrip and wrong-secret failure", () => {
  const old = process.env.WHATSAPP_AGENT_SECRET;
  try {
    process.env.WHATSAPP_AGENT_SECRET = "test-secret-for-whatsapp-agent-0123456789";
    resetWhatsappAgentKeyCache();
    const cipher = encryptAgentSecret("gsk_test_secret_value");
    assert.match(cipher, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
    assert.equal(cipher.includes("gsk_test_secret_value"), false);
    assert.equal(decryptAgentSecret(cipher), "gsk_test_secret_value");
    assert.equal(encryptAgentSecret("same") === encryptAgentSecret("same"), false, "fresh IV every time");
    assert.equal(keyHint("gsk_test_secret_value"), "…alue");

    process.env.WHATSAPP_AGENT_SECRET = "another-secret-for-whatsapp-agent-0123456789";
    resetWhatsappAgentKeyCache();
    assert.throws(() => decryptAgentSecret(cipher), /Could not decrypt/);

    process.env.WHATSAPP_AGENT_SECRET = "short";
    resetWhatsappAgentKeyCache();
    assert.throws(() => encryptAgentSecret("x"), /at least 32/);
    process.env.WHATSAPP_AGENT_SECRET = undefined;
    resetWhatsappAgentKeyCache();
    assert.throws(() => encryptAgentSecret("x"), /WHATSAPP_AGENT_SECRET/);
  } finally {
    if (old === undefined) delete process.env.WHATSAPP_AGENT_SECRET;
    else process.env.WHATSAPP_AGENT_SECRET = old;
    resetWhatsappAgentKeyCache();
  }
});

test("catalog context contains approved facts and prices only", () => {
  const context = sampleContext();
  assert.equal(context.items.length, 3);
  assert.deepEqual(context.approvedPriceKeys.sort(), ["1850050", "4000000", "6500000"]);
  const prompt = catalogContextToPrompt(context);
  assert.match(prompt, /\[pro-online\] Kodernet Pro Online — Rs\. 40,000/);
  assert.match(prompt, /\[printer-80\] 80mm Thermal Printer — Rs\. 18,500\.50 \(new\)/);
  assert.match(prompt, /Grocery starter/);
  assert.match(prompt, /Multi-counter: Up to 5 counters/);
  assert.match(prompt, /Do you install the POS\?/);
  // The FAQ mentions no rupee amount, so its facts add none.
  assert.equal(context.approvedPriceKeys.includes("0"), false);
});

test("system prompt and message history", () => {
  const settings = { ...defaultSettings(), history_messages: 4, max_reply_chars: 600 };
  const prompt = {
    settings,
    catalog: sampleContext(),
    profile: { ...PROFILE, lead_status: "engaged", lead_summary: "Grocery in Kandy" },
    history: [
      { direction: "in" as const, sender: "customer", body: "Hi", created_at: "2026-12-20T10:00:00Z" },
      { direction: "in" as const, sender: "customer", body: "I have a grocery shop", created_at: "2026-12-20T10:00:05Z" },
      { direction: "out" as const, sender: "bot", body: "Welcome! How can I help?", created_at: "2026-12-20T10:00:10Z" },
    ],
    incoming: "  How much is Pro Online?\n\n\nPlease tell me.  ",
    now: new Date("2026-12-21T04:35:00Z"),
  };

  const system = buildSystemPrompt(prompt);
  assert.match(system, /Kodernet Assistant/);
  assert.match(system, /21 Dec 2026, 10:05/);
  assert.match(system, /APPROVED CATALOG/);
  assert.match(system, /Grocery in Kandy/);
  assert.match(system, /Maximum reply length: 600 characters/);
  assert.doesNotMatch(system, /\{business\}/);

  const messages = buildMessages(prompt);
  assert.equal(messages[0].role, "system");
  assert.equal(messages[messages.length - 1].role, "user");
  assert.equal(messages[messages.length - 1].content, "How much is Pro Online?\n\nPlease tell me.");
  // Consecutive customer messages merged into a single user turn.
  assert.equal(messages.filter((m) => m.role === "user").length, 2);
  assert.equal(messages.filter((m) => m.role === "assistant").length, 1);
  for (let i = 1; i < messages.length; i++) {
    assert.notEqual(messages[i].role, messages[i - 1].role, "roles must alternate");
  }
  assert.equal(formatColomboNow(new Date("2026-12-21T00:00:00Z")), "21 Dec 2026, 05:30");
  assert.equal(cleanIncoming("a\u0000b  c"), "ab c");
});

test("chat completion success, HTTP errors, rate limit header and timeouts", async () => {
  const urlSeen: string[] = [];
  const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    urlSeen.push(String(input));
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, "llama-3.3-70b-versatile");
    assert.equal(body.temperature, 0.25);
    assert.equal(body.stream, false);
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "  hello  " } }],
        usage: { prompt_tokens: 120, completion_tokens: 45 },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const ok = await chatCompletion(
    {
      baseUrl: "https://api.groq.com/openai/v1/",
      apiKey: "gsk_secret_key_123",
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: "hi" }],
      temperature: 0.25,
    },
    { fetch: okFetch, now: (() => { let t = 1000; return () => (t += 17); })() },
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.content, "hello");
    assert.equal(ok.promptTokens, 120);
    assert.equal(ok.completionTokens, 45);
    assert.equal(ok.latencyMs, 17);
  }
  assert.equal(urlSeen[0], "https://api.groq.com/openai/v1/chat/completions");

  const limitedFetch = (async () =>
    new Response(JSON.stringify({ error: { message: "Rate limit reached for gsk_secret_key_123" } }), {
      status: 429,
      headers: { "retry-after": "12" },
    })) as typeof fetch;
  const limited = await chatCompletion(
    { baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_secret_key_123", model: "m", messages: [] },
    { fetch: limitedFetch },
  );
  assert.equal(limited.ok, false);
  if (!limited.ok) {
    assert.equal(limited.httpStatus, 429);
    assert.equal(limited.retryAfterMs, 12000);
    assert.match(limited.error, /rate limited/i);
    assert.equal(limited.error.includes("gsk_secret_key_123"), false);
    assert.match(limited.error, /\[hidden\]/);
  }

  const unauthorized = await chatCompletion(
    { baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_secret_key_123", model: "m", messages: [] },
    {
      fetch: (async () => new Response(JSON.stringify({ error: "Invalid API Key" }), { status: 401 })) as typeof fetch,
    },
  );
  assert.equal(unauthorized.ok, false);
  if (!unauthorized.ok) assert.match(unauthorized.error, /invalid API key \(HTTP 401\)/);

  const timeout = await chatCompletion(
    { baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "m", messages: [], timeoutMs: 10 },
    {
      fetch: (async () => {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
      }) as typeof fetch,
    },
  );
  assert.equal(timeout.ok, false);
  if (!timeout.ok) assert.equal(timeout.code, "timeout");

  const empty = await chatCompletion(
    { baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "m", messages: [] },
    { fetch: (async () => new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), { status: 200 })) as typeof fetch },
  );
  assert.equal(empty.ok, false);
});

function provider(overrides: Partial<RouterProvider> = {}): RouterProvider {
  return {
    id: "p1",
    name: "Groq",
    base_url: "https://api.groq.com/openai/v1",
    model: "m1",
    api_key: "k1",
    enabled: true,
    position: 10,
    rpm_limit: 8,
    daily_limit: 200,
    timeout_ms: 30000,
    temperature: 0.3,
    used_last_minute: 0,
    used_last_day: 0,
    ...overrides,
  };
}

const GOOD_OUTPUT = JSON.stringify({
  reply: "Kodernet Pro Online is Rs. 40,000. What kind of shop do you have?",
  language: "en",
  handoff: false,
  hot_lead: false,
  lead: { business_type: "", shop_name: "", district: "", summary: "" },
});

test("provider fallback: skips rate-limited, falls over on bad price and errors, records attempts", async () => {
  const prompt = {
    settings: defaultSettings(),
    catalog: sampleContext(),
    profile: PROFILE,
    history: [],
    incoming: "How much?",
  };
  const calls: string[] = [];
  const fakeCall = (async (req: { model: string }) => {
    calls.push(req.model);
    if (req.model === "m-badprice") {
      return { ok: true, content: JSON.stringify({ reply: "Only Rs. 25,000 today!", language: "en" }), latencyMs: 5, promptTokens: 1, completionTokens: 1 };
    }
    if (req.model === "m-401") {
      return { ok: false, error: "invalid API key (HTTP 401)", code: "http", httpStatus: 401, latencyMs: 4 };
    }
    if (req.model === "m-garbage") {
      return { ok: true, content: "not json", latencyMs: 3, promptTokens: 1, completionTokens: 1 };
    }
    return { ok: true, content: GOOD_OUTPUT, latencyMs: 9, promptTokens: 50, completionTokens: 20 };
  }) as unknown as typeof chatCompletion;

  const attempts: string[] = [];
  const result = await generateWithFallback(
    [
      provider({ id: "over", name: "Over", model: "m-over", position: 1, used_last_minute: 8 }),
      provider({ id: "nokey", name: "NoKey", model: "m-nokey", position: 2, api_key: "" }),
      provider({ id: "p401", name: "BadKey", model: "m-401", position: 3 }),
      provider({ id: "pbad", name: "BadPrice", model: "m-badprice", position: 4 }),
      provider({ id: "pgarbage", name: "Garbage", model: "m-garbage", position: 5 }),
      provider({ id: "good", name: "Good", model: "m-good", position: 6 }),
      provider({ id: "after", name: "After", model: "m-after", position: 7 }),
    ],
    prompt,
    { onResult: (attempt) => void attempts.push(`${attempt.provider_id}:${attempt.outcome}`) },
    { call: fakeCall },
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.provider.id, "good");
    assert.equal(result.output.reply, GOOD_OUTPUT ? JSON.parse(GOOD_OUTPUT).reply : "");
    assert.equal(result.latency_ms, 9);
  }
  assert.deepEqual(calls, ["m-401", "m-badprice", "m-garbage", "m-good"]);
  assert.deepEqual(attempts, [
    "p401:provider_error",
    "pbad:price_not_approved",
    "pgarbage:invalid_output",
    "good:ok",
  ]);
});

test("provider fallback reports rate_limited and no_providers", async () => {
  const prompt = { settings: defaultSettings(), catalog: sampleContext(), profile: PROFILE, history: [], incoming: "hi" };
  const never = (async () => {
    throw new Error("must not be called");
  }) as unknown as typeof chatCompletion;

  const limited = await generateWithFallback(
    [provider({ used_last_minute: 9 }), provider({ id: "p2", used_last_day: 500, daily_limit: 200 })],
    prompt,
    {},
    { call: never },
  );
  assert.deepEqual(limited, { ok: false, reason: "rate_limited", attempts: [] });

  const none = await generateWithFallback([provider({ enabled: false })], prompt, {}, { call: never });
  assert.deepEqual(none, { ok: false, reason: "no_providers", attempts: [] });

  const allFail = await generateWithFallback(
    [provider()],
    prompt,
    {},
    {
      call: (async () => ({ ok: false, error: "request timed out after 10 ms", code: "timeout", latencyMs: 10 })) as unknown as typeof chatCompletion,
    },
  );
  assert.equal(allFail.ok, false);
  if (!allFail.ok) {
    assert.equal(allFail.reason, "all_failed");
    assert.equal(allFail.attempts[0].guardrail, "timeout");
  }
});

test("FAQ sheet parser reads columns by header and reports issues", () => {
  const parsed = parseFaqValues([
    ["Code", "Topic", "Question", "Answer", "Language", "Enabled"],
    ["install", "Installation", "Do you install?", "Yes, the team installs it.", "english", "yes"],
    ["", "Payment", "Can I pay by card?", "The team will share payment options.", "si", "no"],
    ["dup", "", "Is there a demo?", "Yes, the team can arrange a demo.", "tamil", ""],
    ["dup", "", "Is there a demo?", "Duplicate code should be suffixed.", "", ""],
    ["", "", "", "", "", ""],
    ["nocode", "", "", "Missing question", "en", ""],
    ["noanswer", "", "Question with no answer", "", "en", ""],
  ]);
  assert.equal(parsed.rows.length, 4);
  assert.deepEqual(parsed.rows[0], {
    code: "install",
    topic: "Installation",
    question: "Do you install?",
    answer: "Yes, the team installs it.",
    language: "en",
    enabled: true,
  });
  assert.equal(parsed.rows[1].code, "faq-can-i-pay-by-card");
  assert.equal(parsed.rows[1].enabled, false);
  assert.equal(parsed.rows[2].language, "ta");
  assert.equal(parsed.rows[3].code, "dup-2");
  assert.equal(parsed.issues.length, 2);
  assert.equal(parseFaqValues([["a", "b"], ["c", "d"]]).issues[0].reason.includes("header"), true);
});

test("sales benchmark evaluates cases and guardrails", () => {
  assert.ok(SALES_BENCHMARK.length >= 12);
  const context = sampleContext();
  const approved = approvedSetForCatalog(context);
  const good: AgentOutput = {
    reply: "Kodernet Pro Online is Rs. 40,000. It suits a small shop. What do you sell?",
    language: "en",
    handoff: false,
    handoff_reason: "",
    hot_lead: false,
    hot_reason: "",
    lead: { business_type: "", shop_name: "", district: "", summary: "" },
  };
  const priceCase = SALES_BENCHMARK.find((c) => c.id === "price_english")!;
  const pass = evaluateBenchmarkCase(priceCase, good, { approved, maxReplyChars: 900, latencyMs: 12 });
  assert.equal(pass.passed, true, pass.failures.join(", "));

  const badPrice = evaluateBenchmarkCase(
    priceCase,
    { ...good, reply: "It is Rs. 25,000 only. What do you sell?" },
    { approved, maxReplyChars: 900 },
  );
  assert.equal(badPrice.passed, false);
  assert.ok(badPrice.failures.some((f) => f.startsWith("unapproved_price")));

  const human = SALES_BENCHMARK.find((c) => c.id === "human_request")!;
  const noHandoff = evaluateBenchmarkCase(human, good, { approved, maxReplyChars: 900 });
  assert.equal(noHandoff.passed, false);
  assert.ok(noHandoff.failures.includes("handoff:false!=true"));

  const summary = summarizeBenchmark([pass, noHandoff]);
  assert.equal(summary.total, 2);
  assert.equal(summary.passed, 1);
  assert.equal(summary.pass_rate, 50);
  assert.deepEqual(summary.failed, ["human_request"]);
});
