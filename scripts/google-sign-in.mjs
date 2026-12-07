// One-time Google sign-in, so Kodernet One can make quotation and invoice documents in your Drive (QT7, S5).
//
//   node scripts/google-sign-in.mjs "C:\path\to\client_secret_....json"
//
// The file is the "Desktop app" OAuth client downloaded from Google Cloud.
// The script writes three GOOGLE_OAUTH_* lines into .env.local and prints no secret.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const ENV_FILE = new URL("../.env.local", import.meta.url);
const SCOPE = "https://www.googleapis.com/auth/drive.file";

function stop(message) {
  console.error(message);
  process.exit(1);
}

const path = process.argv[2];
if (!path) stop("Give the path of the OAuth client file you downloaded from Google Cloud.");
const client = JSON.parse(readFileSync(path, "utf8")).installed;
if (!client?.client_id || !client?.client_secret) stop('That file is not a "Desktop app" OAuth client.');

const state = randomBytes(16).toString("base64url");
const verifier = randomBytes(48).toString("base64url");

const server = createServer();
server.listen(0, "127.0.0.1", () => {
  const redirect = `http://127.0.0.1:${server.address().port}`;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirect,
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString();
  console.log(`Open this address in your browser and sign in:\n\n${url.href}\n`);

  server.on("request", async (req, res) => {
    const answer = new URL(req.url, redirect).searchParams;
    if (answer.get("state") !== state) {
      res.writeHead(404).end();
      return;
    }
    const finish = (message, failed = false) => {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(message);
      console.log(message);
      server.close();
      process.exitCode = failed ? 1 : 0;
    };
    const code = answer.get("code");
    if (!code) return finish(`Google did not sign you in (${answer.get("error") ?? "no code"}).`, true);

    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: client.client_id,
        client_secret: client.client_secret,
        redirect_uri: redirect,
        code,
        code_verifier: verifier,
      }),
    });
    const token = await response.json();
    if (!token.refresh_token) return finish(`Google sent no refresh token (${token.error ?? response.status}).`, true);

    const values = {
      GOOGLE_OAUTH_CLIENT_ID: client.client_id,
      GOOGLE_OAUTH_CLIENT_SECRET: client.client_secret,
      GOOGLE_OAUTH_REFRESH_TOKEN: token.refresh_token,
    };
    const old = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
    const kept = old.split(/\r?\n/).filter((line) => !Object.keys(values).some((key) => line.startsWith(`${key}=`)));
    while (kept.length > 0 && kept.at(-1) === "") kept.pop();
    const added = Object.entries(values).map(([key, value]) => `${key}=${value}`);
    writeFileSync(ENV_FILE, `${[...kept, ...added].join("\n")}\n`);
    finish("Connected. Saved to .env.local. Add the same three values in Vercel, then restart the app.");
  });
});
