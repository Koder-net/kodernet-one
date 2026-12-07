// QT6, QT7, QT8, S5: the new amounts, the document content, the .docx file, the Drive client and conversion.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inflateRawSync } from "node:zlib";
import { buildQuotationDetail } from "../lib/db/quotations.ts";
import { calculateQuote, parseQuotationDraft } from "../lib/sales/quotation.ts";
import { convertQuotation } from "../lib/db/invoices.ts";
import type { QueryClient } from "../lib/db/transaction.ts";
import { buildInvoiceContent, buildQuotationContent } from "../lib/sales/document-content.ts";
import { renderDocumentDocx } from "../lib/sales/document-docx.ts";
import { parseConversion, parseNewInvoice } from "../lib/sales/invoice.ts";
import { openOrCreateDoc, readDriveConfig } from "../lib/google/drive.ts";

// The owner's printed sample: three hardware items, delivery, a discount and an advance.
function sample(customerName = "Sample Customer") {
  const header = {
    id: "12345678-aaaa",
    status: "issued" as const,
    customer_name: customerName,
    customer_phone: "0700000000",
    customer_email: null,
    valid_until: null,
    discount_kind: "fixed",
    discount_value: "2000.00",
    tax_rate: "0",
    notes: null,
    created_by: "owner",
    issued_at: "2026-11-17T20:00:00Z",
    created_at: "2026-11-17T20:00:00Z",
    updated_at: "2026-11-17T20:00:00Z",
    quote_number: "9",
    business_type: "BookShop",
    delivery_charge: "5000.00",
    advance_amount: "17700.00",
  };
  const line = (n: number, name: string, price: string, kind: string) => ({
    quotation_id: header.id,
    line_no: n,
    item_id: `i${n}`,
    item_name: name,
    unit_price: price,
    quantity: 1,
    discount_kind: "none",
    discount_value: null,
    item_kind: kind,
  });
  return buildQuotationDetail(header, [
    line(1, "Cash Drawer", "12500.00", "hardware"),
    line(2, "Offline Basic POS software", "40000.00", "software"),
    line(3, "X Printer (XP-80T)", "12500.00", "hardware"),
    line(4, "Desktop Scanner", "15500.00", "hardware"),
  ]);
}

test("the document groups hardware and adds up like the printed sample", () => {
  const content = buildQuotationContent(sample());

  assert.deepEqual(content.details, ["Quotation NO: 109", "Quotation Date: 18-11-2026"]);
  assert.deepEqual(
    content.rows.map((row) => [row.no, row.title, row.amount]),
    [
      [1, "Offline Basic POS software", "LKR.40,000.00"],
      [2, "POS hardware components", "LKR.40,500.00"],
      [3, "Delivery Charges", "LKR.5,000.00"],
    ],
  );
  assert.equal(content.rows[1].bullets[0], "CASH DRAWER - RS. 12,500");
  assert.equal(content.rowsTotal, "LKR.85,500.00");
  assert.deepEqual(
    content.payment.map((row) => row.amount),
    ["LKR.85,500.00", "LKR.17,700.00", "-LKR.2,000.00", "LKR.65,800.00"],
  );
});

test("delivery is added to the total, and the advance only lowers the balance", () => {
  const lines = [{ unitPriceCents: BigInt(100_000), quantity: 1 }];
  const result = calculateQuote(lines, { taxRate: "0", deliveryCents: BigInt(5_000), advanceCents: BigInt(25_000) });
  assert.equal(result.ok && result.value.totalCents, BigInt(105_000));
  assert.equal(result.ok && result.value.balanceCents, BigInt(80_000));

  const tooMuch = calculateQuote(lines, { taxRate: "0", advanceCents: BigInt(100_001) });
  assert.deepEqual(tooMuch, { ok: false, reason: "Advance payment cannot exceed the total" });
});

test("the new form fields are read as text, and empty means zero", () => {
  const base = { customerName: "Shop", lines: [{ itemId: "i1", quantity: 1 }] };
  const parsed = parseQuotationDraft({ ...base, businessType: " BookShop ", deliveryCharge: "5,000", advanceAmount: "" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(
    [parsed.value.businessType, parsed.value.deliveryCents, parsed.value.advanceCents],
    ["BookShop", BigInt(500_000), BigInt(0)],
  );
  assert.equal(parseQuotationDraft({ ...base, deliveryCharge: 5000 }).ok, false);
  assert.equal(parseQuotationDraft({ ...base, advanceAmount: "-1" }).ok, false);
});

/** Reads the ZIP back through its local headers. */
function unzip(file: Buffer): Map<string, string> {
  const parts = new Map<string, string>();
  let at = 0;
  while (file.readUInt32LE(at) === 0x04034b50) {
    const size = file.readUInt32LE(at + 18);
    const nameLength = file.readUInt16LE(at + 26);
    const name = file.toString("utf8", at + 30, at + 30 + nameLength);
    const start = at + 30 + nameLength;
    parts.set(name, inflateRawSync(file.subarray(start, start + size)).toString("utf8"));
    at = start + size;
  }
  return parts;
}

test("the .docx holds the letterhead header and escapes what was typed", () => {
  const parts = unzip(renderDocumentDocx(buildQuotationContent(sample('A & B <Books> "Ltd"'))));

  assert.ok(parts.has("word/media/letterhead.png"));
  assert.match(parts.get("word/header1.xml") ?? "", /r:embed="rIdLetterhead"/);
  const body = parts.get("word/document.xml") ?? "";
  assert.match(body, /A &amp; B &lt;Books&gt; &quot;Ltd&quot;/);
  assert.match(body, /By accepting this quotation/);
});

test("Google settings are all required, and no reason holds one", () => {
  const missing = readDriveConfig({ GOOGLE_OAUTH_CLIENT_ID: "id", GOOGLE_OAUTH_CLIENT_SECRET: "very-secret" });
  assert.equal(missing.ok, false);
  assert.doesNotMatch(missing.ok ? "" : missing.reason, /very-secret/);
});

const config = { clientId: "id", clientSecret: "secret", refreshToken: "refresh" };

function fakeGoogle(answers: Record<string, unknown>[]) {
  const asked: string[] = [];
  const fakeFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    asked.push(`${init?.method ?? "GET"} ${String(url).split("?")[0]}`);
    return Response.json(answers[asked.length - 1] ?? {});
  };
  return { asked, deps: { fetch: fakeFetch as typeof fetch } };
}

test("a new document goes into the app folder as a Google Doc", async () => {
  const google = fakeGoogle([{ access_token: "t" }, { files: [] }, { id: "folder" }, { id: "doc-1" }]);

  const result = await openOrCreateDoc(config, google.deps, { folder: "Kodernet Quotations", name: "Q", existingId: null, docx: () => Buffer.from("x") });

  assert.deepEqual(result, { ok: true, id: "doc-1", created: true });
  assert.deepEqual(google.asked, [
    "POST https://oauth2.googleapis.com/token",
    "GET https://www.googleapis.com/drive/v3/files",
    "POST https://www.googleapis.com/drive/v3/files",
    "POST https://www.googleapis.com/upload/drive/v3/files",
  ]);
});

test("a document that still exists is opened, not made again", async () => {
  const google = fakeGoogle([{ access_token: "t" }, { trashed: false }]);

  const result = await openOrCreateDoc(config, google.deps, {
    folder: "Kodernet Quotations",
    name: "Q",
    existingId: "doc-1",
    docx: () => assert.fail("must not draw a new document"),
  });

  assert.deepEqual(result, { ok: true, id: "doc-1", created: false });
});

test("an invoice document adds up like the printed sample", () => {
  const line = (description: string, unitPrice: string, kind: "software" | "hardware" | "delivery") => ({
    description,
    unitPrice,
    quantity: 1,
    kind,
  });
  const invoice = {
    number: "KN-2026-0001",
    issuedAt: "2026-11-17T20:00:00Z",
    voided: false,
    customerName: "Sample Customer",
    customerPhone: "0700000000",
    businessType: "BookShop",
    notes: null,
    discount: "2000.00",
    paid: "17700.00",
    lines: [
      line("Offline Basic POS software", "40000.00", "software"),
      line("Cash Drawer", "12500.00", "hardware"),
      line("X Printer (XP-80T)", "12500.00", "hardware"),
      line("Desktop Scanner", "15500.00", "hardware"),
      line("Delivery Charges", "5000.00", "delivery"),
    ],
  };
  const content = buildInvoiceContent(invoice);

  assert.equal(content.title, "INVOICE");
  assert.deepEqual(content.details, ["Invoice NO: KN-2026-0001", "Invoice Date: 18-11-2026"]);
  assert.deepEqual(
    content.rows.map((row) => row.title),
    ["Offline Basic POS software", "POS hardware components", "Delivery Charges"],
  );
  assert.deepEqual(
    content.payment.map((row) => [row.label, row.amount]),
    [
      ["Total Amount", "LKR.85,500.00"],
      ["Advance Payment", "LKR.17,700.00"],
      ["Discount", "-LKR.2,000.00"],
      ["Balance payment", "LKR.65,800.00"],
    ],
  );

  const settled = buildInvoiceContent({ ...invoice, paid: "83500.00" });
  assert.equal(settled.payment[1].label, "Amount Paid");
  assert.equal(settled.payment.at(-1)?.amount, "LKR.0.00");
});

test("a direct invoice gets a delivery line, and a discount no larger than its total", () => {
  const base = { customerName: "Shop", lines: [{ description: "Setup", unitPrice: "1,000", quantity: 1 }] };
  const parsed = parseNewInvoice({ ...base, deliveryCharge: "500", discount: "1,500" });
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.value.lines.at(-1)?.itemKind, "delivery");
  assert.equal(parseNewInvoice({ ...base, discount: "1,000.01" }).ok, false);
});

test("converting records no payment without an amount, and needs an account with one", () => {
  const now = new Date("2026-12-07T06:00:00Z");
  assert.deepEqual(parseConversion({ amount: " " }, now), { ok: true, value: null });
  assert.equal(parseConversion({ amount: "500", method: "cash" }, now).ok, false);
  assert.equal(parseConversion({ amount: "500", method: "cash", accountId: "a1" }, now).ok, true);
});

/** A database holding one quotation: 40,000 software, 5,000 delivery, 2,000 discount. */
function quotationDb(options: { status?: string; invoiced?: string; owed?: string } = {}) {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: QueryClient = {
    async query(text, values) {
      calls.push({ text, values });
      if (text.includes("FROM quotations")) {
        return {
          rows: [
            {
              id: "q1",
              status: options.status ?? "issued",
              customer_name: "Shop",
              discount_kind: "fixed",
              discount_value: "2000.00",
              tax_rate: "0",
              delivery_charge: "5000.00",
              advance_amount: "17700.00",
            },
          ],
        };
      }
      if (text.includes("FROM quotation_lines")) {
        const line = { line_no: 1, item_id: "i1", item_name: "Basic", unit_price: "40000.00", quantity: 1, discount_kind: "none", item_kind: "software" };
        return { rows: [line] };
      }
      if (text.startsWith("SELECT number FROM invoices")) {
        return { rows: options.invoiced ? [{ number: options.invoiced }] : [] };
      }
      if (text.includes("invoice_sequences")) return { rows: [{ last_number: 3 }] };
      if (text.startsWith("SELECT id, number, voided_at")) return { rows: [{ id: "inv", number: "KN-2026-0003" }] };
      if (text.includes("AS balance")) return { rows: [{ balance: options.owed ?? "43000.00" }] };
      if (text.startsWith("INSERT INTO account_transactions")) return { rows: [{ id: "tx" }] };
      return { rows: [] };
    },
  };
  return { client, calls };
}

const ADVANCE = { amountCents: BigInt(1_770_000), method: "cash", paidOn: "2026-12-07", accountId: "a1" };

test("a quotation becomes an invoice with its delivery, discount and advance in one transaction", async () => {
  const db = quotationDb();

  const result = await convertQuotation(db.client, "q1", ADVANCE, "owner", new Date("2026-12-07T06:00:00Z"));

  assert.equal(result.ok && result.number, "KN-2026-0003");
  const stored = db.calls.find((call) => call.text.startsWith("INSERT INTO invoices"));
  assert.deepEqual(stored?.values?.slice(11), ["2000.00", "q1"]);
  assert.deepEqual(
    db.calls.filter((call) => call.text.startsWith("INSERT INTO invoice_lines")).map((call) => [call.values?.[3], call.values?.[4]]),
    [["Basic", "40000.00"], ["Delivery Charges", "5000.00"]],
  );
  assert.ok(db.calls.some((call) => call.text.startsWith("INSERT INTO invoice_payments")));
  assert.ok(db.calls.some((call) => call.text.startsWith("UPDATE quotations SET status = 'accepted'")));
  assert.equal(db.calls.filter((call) => call.text === "BEGIN").length, 1);
  assert.equal(db.calls.at(-1)?.text, "COMMIT");
});

test("a conversion is refused twice over, when declined, or when the advance is too much, and keeps nothing", async () => {
  for (const options of [{ invoiced: "KN-2026-0001" }, { status: "declined" }, { owed: "10.00" }]) {
    const db = quotationDb(options);

    const result = await convertQuotation(db.client, "q1", ADVANCE, "owner", new Date("2026-12-07T06:00:00Z"));

    assert.equal(result.ok, false, JSON.stringify(options));
    assert.equal(db.calls.at(-1)?.text, "ROLLBACK", JSON.stringify(options));
  }
});

test("a new item is not marked on the invoice, and a used one is", () => {
  const line = (description: string) => ({ description, unitPrice: "12500.00", quantity: 1, kind: "hardware" as const });
  const content = buildInvoiceContent({
    number: "KN-2026-0001",
    issuedAt: "2026-12-07T06:00:00Z",
    voided: false,
    customerName: "Shop",
    customerPhone: null,
    businessType: null,
    notes: null,
    discount: "0.00",
    paid: "0.00",
    lines: [line("Cash Drawer (new)"), line("i5 Full Set PC (used)")],
  });

  assert.deepEqual(content.rows[0].bullets, ["CASH DRAWER - RS. 12,500", "I5 FULL SET PC (USED) - RS. 12,500"]);
});
