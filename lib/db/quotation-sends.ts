// Quotation send log and D13 multi-channel delivery (QT5).
import { randomUUID } from "node:crypto";
import {
  MAX_MESSAGE_ATTEMPTS,
  buildMailtoUrl,
  buildQuotationMessage,
  buildWhatsAppShareUrl,
  selectChannelsForContact,
  sendWithRetry,
  type DeliveryMode,
  type MessageChannel,
  type MessageTransport,
  type RequestedChannel,
  type SendAttemptSummary,
} from "../comms/messaging.ts";
import { buildQuotationContent, quotationReference } from "../sales/document-content.ts";
import { renderDocumentPdfBytes, sanitizeDocumentFilename } from "../sales/document-pdf.ts";
import { getQuotationDetail } from "./quotations.ts";
import type { QueryClient } from "./transaction.ts";

export type QuotationSendLogRow = {
  id: string;
  quotationId: string;
  channel: MessageChannel;
  status: "sent" | "failed";
  attemptCount: number;
  provider: string;
  externalId: string | null;
  errorReason: string | null;
  sentBy: string;
  createdAt: string;
};

type DbSendRow = {
  id: string;
  quotation_id: string;
  channel: MessageChannel;
  status: "sent" | "failed";
  attempt_count: number;
  provider: string;
  external_id: string | null;
  error_reason: string | null;
  sent_by: string;
  created_at: string | Date;
};

function mapSendRow(row: DbSendRow): QuotationSendLogRow {
  return {
    id: row.id,
    quotationId: row.quotation_id,
    channel: row.channel,
    status: row.status,
    attemptCount: row.attempt_count,
    provider: row.provider,
    externalId: row.external_id,
    errorReason: row.error_reason,
    sentBy: row.sent_by,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

/** Lists send attempts logged for a quotation, newest first. */
export async function listQuotationSends(
  client: QueryClient,
  quotationId: string,
): Promise<QuotationSendLogRow[]> {
  const res = await client.query(
    `SELECT id, quotation_id, channel, status, attempt_count, provider, external_id, error_reason, sent_by, created_at
     FROM quotation_sends
     WHERE quotation_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [quotationId],
  );
  return (res.rows as DbSendRow[]).map(mapSendRow);
}

/** Records one send attempt outcome into quotation_sends. */
export async function recordQuotationSend(
  client: QueryClient,
  entry: {
    quotationId: string;
    channel: MessageChannel;
    status: "sent" | "failed";
    attemptCount: number;
    provider: string;
    externalId?: string;
    errorReason?: string;
    sentBy: string;
  },
): Promise<QuotationSendLogRow> {
  const id = randomUUID();
  const res = await client.query(
    `INSERT INTO quotation_sends
       (id, quotation_id, channel, status, attempt_count, provider, external_id, error_reason, sent_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, quotation_id, channel, status, attempt_count, provider, external_id, error_reason, sent_by, created_at`,
    [
      id,
      entry.quotationId,
      entry.channel,
      entry.status,
      entry.attemptCount,
      entry.provider,
      entry.externalId ?? null,
      entry.errorReason ?? null,
      entry.sentBy,
    ],
  );
  return mapSendRow(res.rows[0] as DbSendRow);
}

export type SendQuotationResult =
  | { ok: true; results: SendAttemptSummary[]; sends: QuotationSendLogRow[] }
  | { ok: false; reason: string; status: 400 | 404 | 409 };

/** Sends an issued quotation via D13 channel(s) and logs every outcome + attempt count. */
export async function sendAndLogQuotation(
  client: QueryClient,
  options: {
    quotationId: string;
    channel: RequestedChannel;
    mode: DeliveryMode;
    actorId: string;
    transport?: MessageTransport;
  },
): Promise<SendQuotationResult> {
  const quote = await getQuotationDetail(client, options.quotationId);
  if (!quote) return { ok: false, reason: "Quotation not found", status: 404 };
  if (quote.status === "draft") {
    return { ok: false, reason: "Issue the quotation before sending it to the customer", status: 409 };
  }

  const targets = selectChannelsForContact({
    requested: options.channel,
    phone: quote.customerPhone,
    email: quote.customerEmail,
  });
  if (!targets.ok) return { ok: false, reason: targets.reason, status: 400 };

  const message = buildQuotationMessage(quote);
  const pdfBytes = renderDocumentPdfBytes(buildQuotationContent(quote));
  const filename = sanitizeDocumentFilename("Quotation", quote.customerName, quotationReference(quote));

  const results: SendAttemptSummary[] = [];
  for (const target of targets.value) {
    let summary: SendAttemptSummary;
    if (options.mode === "manual") {
      const shareUrl =
        target.channel === "whatsapp"
          ? buildWhatsAppShareUrl(target.to, message.text)
          : buildMailtoUrl(target.to, message.subject, message.text);
      summary = {
        channel: target.channel,
        ok: true,
        attempts: 1,
        maxAttempts: MAX_MESSAGE_ATTEMPTS,
        provider: "manual_link",
        shareUrl,
      };
    } else {
      summary = await sendWithRetry(
        {
          channel: target.channel,
          to: target.to,
          subject: message.subject,
          text: message.text,
          attachmentName: filename,
          attachmentBytes: pdfBytes,
        },
        options.transport,
        MAX_MESSAGE_ATTEMPTS,
      );
    }

    await recordQuotationSend(client, {
      quotationId: quote.id,
      channel: target.channel,
      status: summary.ok ? "sent" : "failed",
      attemptCount: summary.attempts,
      provider: summary.provider,
      externalId: summary.externalId,
      errorReason: summary.errorReason,
      sentBy: options.actorId,
    });
    results.push(summary);
  }

  const sends = await listQuotationSends(client, quote.id);
  return { ok: true, results, sends };
}
