// Makes Google Docs in the owner's own Drive (QT7, S5). A service account has no Drive
// storage and cannot own a file, so this signs in as the owner with a stored refresh
// token. The `drive.file` scope reaches only what this app itself made.
// Server only. The settings and `fetch` are passed in. Nothing here logs, and no
// reason ever holds a credential.
import { createHash, randomUUID } from "node:crypto";
import { record, refused, request } from "../catalog/sheets.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const DOC_TYPE = "application/vnd.google-apps.document";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type DriveConfig = { clientId: string; clientSecret: string; refreshToken: string };
export type DriveDeps = { fetch: typeof fetch };

type Failure = { ok: false; reason: string };
const fail = (reason: string): Failure => ({ ok: false, reason });

export function readDriveConfig(
  env: Readonly<Record<string, string | undefined>>,
): { ok: true; config: DriveConfig } | Failure {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() ?? "";
  const refreshToken = env.GOOGLE_OAUTH_REFRESH_TOKEN?.trim() ?? "";
  if (!clientId || !clientSecret || !refreshToken) {
    return fail("Google Docs is not connected yet. Run scripts/google-sign-in.mjs (see README), or use Download Word.");
  }
  return { ok: true, config: { clientId, clientSecret, refreshToken } };
}

/** Tells whether a saved document still says what the record says. */
export function contentHash(content: unknown): string {
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function googleDocUrl(docId: string): string {
  return `https://docs.google.com/document/d/${encodeURIComponent(docId)}/edit`;
}

async function accessToken(config: DriveConfig, deps: DriveDeps): Promise<{ ok: true; token: string } | Failure> {
  const answer = await request(deps, TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
    }).toString(),
  });
  if (!answer.ok) return answer;
  if (record(answer.body).error === "invalid_grant") {
    return fail("The Google sign-in has expired or was withdrawn. Run scripts/google-sign-in.mjs again.");
  }
  if (!answer.success) return refused("sign-in", answer.status, answer.body);
  const { access_token: token } = record(answer.body);
  return typeof token === "string" && token !== "" ? { ok: true, token } : fail("Google sent no access token");
}

/** The app's folder of this name in the owner's Drive, made on first use. */
async function folderId(name: string, token: string, deps: DriveDeps): Promise<{ ok: true; id: string } | Failure> {
  const authorization = `Bearer ${token}`;
  const url = new URL(FILES_URL);
  url.searchParams.set("q", `name = '${name}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  url.searchParams.set("fields", "files(id)");
  const found = await request(deps, url.href, { headers: { authorization } });
  if (!found.ok) return found;
  if (!found.success) return refused("folder search", found.status, found.body);
  const files = record(found.body).files;
  const existing = Array.isArray(files) ? record(files[0]).id : undefined;
  if (typeof existing === "string") return { ok: true, id: existing };

  const made = await request(deps, `${FILES_URL}?fields=id`, {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: FOLDER_TYPE }),
  });
  if (!made.ok) return made;
  if (!made.success) return refused("new folder", made.status, made.body);
  const { id } = record(made.body);
  return typeof id === "string" ? { ok: true, id } : fail("Google sent no folder id");
}

/** True while the document is still there and not in the bin. */
async function isLive(token: string, docId: string, deps: DriveDeps): Promise<boolean> {
  const answer = await request(deps, `${FILES_URL}/${encodeURIComponent(docId)}?fields=trashed`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return answer.ok && answer.success && record(answer.body).trashed === false;
}

/**
 * Returns the saved document if it still exists. Otherwise uploads the .docx and
 * lets Drive turn it into a new Google Doc.
 */
export async function openOrCreateDoc(
  config: DriveConfig,
  deps: DriveDeps,
  input: { folder: "Kodernet Quotations" | "Kodernet Invoices"; name: string; existingId: string | null; docx: () => Buffer },
): Promise<{ ok: true; id: string; created: boolean } | Failure> {
  const signedIn = await accessToken(config, deps);
  if (!signedIn.ok) return signedIn;
  const { token } = signedIn;

  if (input.existingId && (await isLive(token, input.existingId, deps))) {
    return { ok: true, id: input.existingId, created: false };
  }

  const folder = await folderId(input.folder, token, deps);
  if (!folder.ok) return folder;

  const boundary = `kodernet-${randomUUID()}`;
  const metadata = JSON.stringify({ name: input.name, mimeType: DOC_TYPE, parents: [folder.id] });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Type: ${DOCX_TYPE}\r\n\r\n`),
    input.docx(),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const uploaded = await request(deps, `${UPLOAD_URL}?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": `multipart/related; boundary=${boundary}` },
    body: new Uint8Array(body),
  });
  if (!uploaded.ok) return uploaded;
  if (!uploaded.success) return refused("document upload", uploaded.status, uploaded.body);
  const { id } = record(uploaded.body);
  return typeof id === "string" ? { ok: true, id, created: true } : fail("Google sent no document id");
}
