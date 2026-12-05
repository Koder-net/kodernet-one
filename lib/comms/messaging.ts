// Pure messaging, channel selection (D13), and bounded retry helpers (QT5, S3).
// Zero framework or database imports.
import type { Parsed } from "../input.ts";
import { formatRs, fromDbNumeric } from "../money.ts";

/** Documented maximum delivery attempts per send request (QT5, S3). */
export const MAX_MESSAGE_ATTEMPTS = 3;

export type MessageChannel = "whatsapp" | "email";
export type RequestedChannel = "auto" | "whatsapp" | "email" | "both";
export type DeliveryMode = "api" | "manual";

export type ChannelTarget =
  | { channel: "whatsapp"; to: string }
  | { channel: "email"; to: string };

export type DeliveryRequest = {
  channel: MessageChannel;
  to: string;
  subject?: string;
  text: string;
  attachmentName?: string;
  attachmentBytes?: Uint8Array;
};

export type TransportResult =
  | { ok: true; provider: string; externalId?: string }
  | { ok: false; retryable: boolean; provider: string; reason: string };

export type MessageTransport = (req: DeliveryRequest) => Promise<TransportResult>;

export type SendAttemptSummary = {
  channel: MessageChannel;
  ok: boolean;
  attempts: number;
  maxAttempts: number;
  provider: string;
  externalId?: string;
  errorReason?: string;
  shareUrl?: string;
};

/** Normalizes Sri Lankan local numbers (`07XXXXXXXX`) or international E.164 digits for WhatsApp. */
export function normalizeWhatsAppNumber(phone: string): Parsed<string> {
  const digits = phone.replace(/[^\d]/g, "");
  if (!digits) return { ok: false, reason: "Customer phone number has no digits" };
  const normalized = digits.length === 10 && digits.startsWith("0") ? `94${digits.slice(1)}` : digits;
  if (normalized.length < 8 || normalized.length > 15) {
    return { ok: false, reason: "Customer phone number must have 8 to 15 digits" };
  }
  return { ok: true, value: normalized };
}

/** Validates an optional email address for delivery. */
export function validateEmailAddress(email: string): Parsed<string> {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return { ok: false, reason: "Customer email must be a valid email address" };
  }
  return { ok: true, value: trimmed };
}

/**
 * Selects delivery channels following D13:
 * WhatsApp is primary and Email is secondary when an address exists.
 */
export function selectChannelsForContact(input: {
  requested: RequestedChannel;
  phone: string | null | undefined;
  email: string | null | undefined;
}): Parsed<ChannelTarget[]> {
  const hasPhone = typeof input.phone === "string" && input.phone.trim() !== "";
  const hasEmail = typeof input.email === "string" && input.email.trim() !== "";

  const wantsWhatsApp = input.requested === "whatsapp" || input.requested === "both" || (input.requested === "auto" && hasPhone);
  const wantsEmail = input.requested === "email" || input.requested === "both" || (input.requested === "auto" && hasEmail);

  const targets: ChannelTarget[] = [];

  if (wantsWhatsApp) {
    if (!hasPhone) return { ok: false, reason: "Customer WhatsApp/phone number is required for WhatsApp delivery" };
    const normalized = normalizeWhatsAppNumber(input.phone!);
    if (!normalized.ok) return normalized;
    targets.push({ channel: "whatsapp", to: normalized.value });
  }

  if (wantsEmail) {
    if (!hasEmail) return { ok: false, reason: "Customer email address is required for email delivery" };
    const validEmail = validateEmailAddress(input.email!);
    if (!validEmail.ok) return validEmail;
    targets.push({ channel: "email", to: validEmail.value });
  }

  if (targets.length === 0) {
    return { ok: false, reason: "Add a customer WhatsApp phone number or email address before sending" };
  }
  return { ok: true, value: targets };
}

/** Parses `{ channel, mode }` from a send endpoint request body. */
export function parseSendRequest(body: unknown): Parsed<{ channel: RequestedChannel; mode: DeliveryMode }> {
  const rec = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  const rawChannel = rec.channel ?? "auto";
  if (rawChannel !== "auto" && rawChannel !== "whatsapp" && rawChannel !== "email" && rawChannel !== "both") {
    return { ok: false, reason: 'Channel must be "auto", "whatsapp", "email", or "both"' };
  }
  const rawMode = rec.mode ?? "api";
  if (rawMode !== "api" && rawMode !== "manual") {
    return { ok: false, reason: 'Mode must be "api" or "manual"' };
  }
  return { ok: true, value: { channel: rawChannel, mode: rawMode } };
}

export function buildQuotationMessage(input: {
  id: string;
  customerName: string;
  total: string;
  validUntil: string | null;
  lineCount: number;
}): { subject: string; text: string } {
  const ref = input.id.slice(0, 8).toUpperCase();
  const totalText = formatRs(fromDbNumeric(input.total));
  const validPart = input.validUntil ? ` Valid until ${input.validUntil}.` : "";
  return {
    subject: `Kodernet Quotation ${ref} — ${totalText}`,
    text: `Hello ${input.customerName}, here is your Kodernet quotation (${ref}) for ${input.lineCount} item(s). Total: ${totalText}.${validPart}`,
  };
}

export function buildWhatsAppShareUrl(normalizedDigits: string, text: string): string {
  return `https://wa.me/${encodeURIComponent(normalizedDigits)}?text=${encodeURIComponent(text)}`;
}

export function buildMailtoUrl(email: string, subject: string, text: string): string {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Environment-configured HTTP transport using built-in fetch (no extra runtime dependencies). */
export async function defaultEnvTransport(
  req: DeliveryRequest,
  env: Record<string, string | undefined> = process.env,
  fetchFn: typeof fetch = fetch,
): Promise<TransportResult> {
  if (req.channel === "whatsapp") {
    const waToken = env.WHATSAPP_TOKEN?.trim();
    const waPhoneId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    if (waToken && waPhoneId) {
      try {
        const res = await fetchFn(`https://graph.facebook.com/v21.0/${encodeURIComponent(waPhoneId)}/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${waToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: req.to,
            type: "text",
            text: { body: req.text },
          }),
        });
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[] };
          return { ok: true, provider: "whatsapp_cloud", externalId: json.messages?.[0]?.id };
        }
        return {
          ok: false,
          retryable: isRetryableStatus(res.status),
          provider: "whatsapp_cloud",
          reason: `WhatsApp Cloud API returned HTTP ${res.status}`,
        };
      } catch (err) {
        return {
          ok: false,
          retryable: true,
          provider: "whatsapp_cloud",
          reason: err instanceof Error ? err.message : "WhatsApp network error",
        };
      }
    }

    const webhook = env.WHATSAPP_WEBHOOK_URL?.trim();
    if (webhook) {
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (env.WHATSAPP_WEBHOOK_SECRET) {
          headers["x-webhook-secret"] = env.WHATSAPP_WEBHOOK_SECRET;
        }
        const res = await fetchFn(webhook, {
          method: "POST",
          headers,
          body: JSON.stringify({
            to: req.to,
            text: req.text,
            attachmentName: req.attachmentName,
            attachmentBase64: req.attachmentBytes ? Buffer.from(req.attachmentBytes).toString("base64") : undefined,
          }),
        });
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as { id?: string };
          return { ok: true, provider: "whatsapp_webhook", externalId: json.id };
        }
        return {
          ok: false,
          retryable: isRetryableStatus(res.status),
          provider: "whatsapp_webhook",
          reason: `WhatsApp webhook returned HTTP ${res.status}`,
        };
      } catch (err) {
        return {
          ok: false,
          retryable: true,
          provider: "whatsapp_webhook",
          reason: err instanceof Error ? err.message : "WhatsApp webhook network error",
        };
      }
    }

    return {
      ok: false,
      retryable: false,
      provider: "whatsapp_unconfigured",
      reason: "WhatsApp API not configured (use manual share or set WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID)",
    };
  }

  // Email via Resend API or configured webhook
  const resendKey = env.RESEND_API_KEY?.trim();
  const emailFrom = env.EMAIL_FROM?.trim();
  if (resendKey && emailFrom) {
    try {
      const payload: Record<string, unknown> = {
        from: emailFrom,
        to: [req.to],
        subject: req.subject ?? "Kodernet Notification",
        text: req.text,
      };
      if (req.attachmentName && req.attachmentBytes) {
        payload.attachments = [
          {
            filename: req.attachmentName,
            content: Buffer.from(req.attachmentBytes).toString("base64"),
          },
        ];
      }
      const res = await fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { id?: string };
        return { ok: true, provider: "resend", externalId: json.id };
      }
      return {
        ok: false,
        retryable: isRetryableStatus(res.status),
        provider: "resend",
        reason: `Email API returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        provider: "resend",
        reason: err instanceof Error ? err.message : "Email network error",
      };
    }
  }

  const emailWebhook = env.EMAIL_WEBHOOK_URL?.trim();
  if (emailWebhook) {
    try {
      const res = await fetchFn(emailWebhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: req.to,
          subject: req.subject,
          text: req.text,
          attachmentName: req.attachmentName,
          attachmentBase64: req.attachmentBytes ? Buffer.from(req.attachmentBytes).toString("base64") : undefined,
        }),
      });
      if (res.ok) {
        const json = (await res.json().catch(() => ({}))) as { id?: string };
        return { ok: true, provider: "email_webhook", externalId: json.id };
      }
      return {
        ok: false,
        retryable: isRetryableStatus(res.status),
        provider: "email_webhook",
        reason: `Email webhook returned HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        retryable: true,
        provider: "email_webhook",
        reason: err instanceof Error ? err.message : "Email webhook network error",
      };
    }
  }

  return {
    ok: false,
    retryable: false,
    provider: "email_unconfigured",
    reason: "Email API not configured (use manual share or set RESEND_API_KEY + EMAIL_FROM)",
  };
}

/** Attempts delivery up to `maxAttempts` (default 3) on retryable failures; stops early on permanent failures. */
export async function sendWithRetry(
  req: DeliveryRequest,
  transport: MessageTransport = (r) => defaultEnvTransport(r),
  maxAttempts: number = MAX_MESSAGE_ATTEMPTS,
): Promise<SendAttemptSummary> {
  const cap = Math.max(1, Math.min(maxAttempts, MAX_MESSAGE_ATTEMPTS));
  let attempts = 0;
  let lastProvider: string = req.channel;
  let lastReason = "Delivery failed";

  while (attempts < cap) {
    attempts += 1;
    const outcome = await transport(req);
    lastProvider = outcome.provider;
    if (outcome.ok) {
      return {
        channel: req.channel,
        ok: true,
        attempts,
        maxAttempts: cap,
        provider: outcome.provider,
        externalId: outcome.externalId,
      };
    }
    lastReason = outcome.reason;
    if (!outcome.retryable) {
      break;
    }
  }

  return {
    channel: req.channel,
    ok: false,
    attempts,
    maxAttempts: cap,
    provider: lastProvider,
    errorReason: lastReason,
  };
}
