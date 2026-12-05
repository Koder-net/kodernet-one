import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSessionToken, readSessionToken, SESSION_TTL_MS } from "../lib/session.ts";
import { base32Decode, base32Encode, newTotpSecret, otpauthUri, stepAt, totpCode, verifyTotp } from "../lib/totp.ts";

// The shared secret of the RFC 6238 test vectors.
const KEY = Buffer.from("12345678901234567890", "ascii");
const SECRET = base32Encode(KEY);

test("codes match the RFC 6238 SHA-1 test vectors", () => {
  const vectors: [number, string][] = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];

  for (const [seconds, code] of vectors) {
    assert.equal(totpCode(KEY, stepAt(new Date(seconds * 1000)), 8), code, String(seconds));
  }
});

test("base32 round trips, and a new secret is 160 bits", () => {
  assert.equal(SECRET, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(base32Decode(SECRET), KEY);
  assert.equal(base32Decode(newTotpSecret()).length, 20);
  assert.notEqual(newTotpSecret(), newTotpSecret());
});

test("the window accepts one step either side of now and no more", () => {
  const now = new Date(1_700_000_015_000);
  const step = stepAt(now);
  const code = (offset: number) => totpCode(KEY, step + offset);

  assert.deepEqual(
    [-2, -1, 0, 1, 2].map((offset) => verifyTotp(SECRET, code(offset), now, null)),
    [null, step - 1, step, step + 1, null],
  );
});

test("a code cannot be used again, and neither can an older one", () => {
  const now = new Date(1_700_000_015_000);
  const step = stepAt(now);

  assert.equal(verifyTotp(SECRET, totpCode(KEY, step), now, step), null);
  assert.equal(verifyTotp(SECRET, totpCode(KEY, step - 1), now, step), null);
  assert.equal(verifyTotp(SECRET, totpCode(KEY, step + 1), now, step), step + 1);
});

test("anything but six digits is refused", () => {
  const now = new Date(59_000);

  for (const code of ["", "28708", "2870822", "28708a", " 287082", "94287082"]) {
    assert.equal(verifyTotp(SECRET, code, now, null), null, JSON.stringify(code));
  }
  assert.equal(verifyTotp(SECRET, "287082", now, null), 1);
});

test("the authenticator link names the account", () => {
  assert.equal(
    otpauthUri("nimal.p", SECRET),
    `otpauth://totp/Kodernet%20One:nimal.p?secret=${SECRET}&issuer=Kodernet%20One`,
  );
});

test("a session token names its user and expires after twelve hours", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  const staff = makeSessionToken("key", "8d3f-11", now);
  const breakGlass = makeSessionToken("key", null, now);
  const later = new Date(now.getTime() + SESSION_TTL_MS);

  assert.equal(readSessionToken("key", staff.token, now)?.userId, "8d3f-11");
  assert.deepEqual(readSessionToken("key", staff.token, now)?.issuedAt, now);
  assert.equal(readSessionToken("key", breakGlass.token, now)?.userId, null);
  assert.equal(readSessionToken("key", staff.token, later), null);
  assert.equal(readSessionToken("other key", staff.token, now), null);
});

test("a changed or malformed session token is refused", () => {
  const now = new Date("2026-12-05T10:00:00Z");
  const [expires, user, signature] = makeSessionToken("key", "user-1", now).token.split(".");

  const forged = [
    `${expires}.user-2.${signature}`,
    `${Number(expires) + 1}.${user}.${signature}`,
    // Dropping the user must not turn a staff session into a break-glass one.
    `${expires}.${signature}`,
    `${expires}.${user}.${signature}.x`,
    "",
    "a.b",
  ];
  for (const token of forged) assert.equal(readSessionToken("key", token, now), null, token);
});
