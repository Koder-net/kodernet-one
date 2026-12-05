import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  DEFAULT_LOCKED_CAPABILITIES,
  generateEd25519Keypair,
  signLicenceToken,
  verifyLicenceToken,
  type LicenceTokenClaims,
} from "../lib/licensing/token.ts";

interface VectorFile {
  version: string;
  kid: string;
  testPrivateSeedHex: string;
  testPublicKeyRawHex: string;
  testPublicKeyPem: string;
  verifiedAtIso: string;
  expiredAtIso: string;
  vectors: Array<{
    name: string;
    claims: LicenceTokenClaims;
    signingInput: string;
    signatureB64Url: string;
    token: string;
  }>;
}

const VECTOR_DATA = JSON.parse(
  readFileSync(new URL("./vectors/licence-token-v1.json", import.meta.url), "utf8"),
) as VectorFile;

test("shared vectors sign deterministically and verify with PEM and raw hex keys", () => {
  const verifiedAt = new Date(VECTOR_DATA.verifiedAtIso);

  for (const vec of VECTOR_DATA.vectors) {
    const signed = signLicenceToken(vec.claims, {
      kid: VECTOR_DATA.kid,
      privateKey: VECTOR_DATA.testPrivateSeedHex,
    });
    assert.equal(signed.ok, true, vec.name);
    if (!signed.ok) continue;

    assert.equal(signed.signingInput, vec.signingInput);
    assert.equal(signed.signatureB64Url, vec.signatureB64Url);
    assert.equal(signed.token, vec.token);

    for (const pub of [VECTOR_DATA.testPublicKeyPem, VECTOR_DATA.testPublicKeyRawHex]) {
      const verified = verifyLicenceToken(vec.token, {
        publicKeys: { [VECTOR_DATA.kid]: pub },
        now: verifiedAt,
        expectedMachineId: vec.claims.machineId,
      });
      assert.equal(verified.ok, true, `${vec.name} failed verification`);
      if (verified.ok) {
        assert.equal(verified.kid, VECTOR_DATA.kid);
        assert.deepEqual(verified.claims, vec.claims);
      }
    }
  }
});

test("tampered payload, tampered signature, unknown kid, wrong machine, and expiry all fail", () => {
  const vec = VECTOR_DATA.vectors[0];
  const publicKeys = { [VECTOR_DATA.kid]: VECTOR_DATA.testPublicKeyPem };
  const verifiedAt = new Date(VECTOR_DATA.verifiedAtIso);

  // Tamper payload: flip one character inside payload base64url segment
  const parts = vec.token.split(".");
  const tamperedPayload =
    parts[2].slice(0, -2) + (parts[2].endsWith("AA") ? "AB" : "AA");
  const badPayloadRes = verifyLicenceToken([parts[0], parts[1], tamperedPayload, parts[3]].join("."), {
    publicKeys,
    now: verifiedAt,
  });
  assert.equal(badPayloadRes.ok, false);
  if (!badPayloadRes.ok) assert.equal(badPayloadRes.reason, "invalid_signature");

  // Tamper signature
  const badSig = parts[3].slice(0, -1) + (parts[3].endsWith("A") ? "B" : "A");
  const badSigRes = verifyLicenceToken([parts[0], parts[1], parts[2], badSig].join("."), {
    publicKeys,
    now: verifiedAt,
  });
  assert.equal(badSigRes.ok, false);
  if (!badSigRes.ok) assert.equal(badSigRes.reason, "invalid_signature");

  // Unknown kid
  const unknownKid = verifyLicenceToken(vec.token, { publicKeys: { other: VECTOR_DATA.testPublicKeyPem }, now: verifiedAt });
  assert.equal(unknownKid.ok, false);
  if (!unknownKid.ok) assert.equal(unknownKid.reason, "unknown_kid");

  // Wrong machine
  const wrongMachine = verifyLicenceToken(vec.token, {
    publicKeys,
    now: verifiedAt,
    expectedMachineId: "other-machine",
  });
  assert.equal(wrongMachine.ok, false);
  if (!wrongMachine.ok) assert.equal(wrongMachine.reason, "wrong_machine");

  // Expired token
  const expired = verifyLicenceToken(vec.token, {
    publicKeys,
    now: new Date(VECTOR_DATA.expiredAtIso),
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.reason, "expired");
});

test("generated PEM keypair signs and verifies across key rotation ids", () => {
  const kp1 = generateEd25519Keypair();
  const kp2 = generateEd25519Keypair();

  const claims: LicenceTokenClaims = {
    kind: "licence",
    sub: "lic#7",
    machineId: "pc-07",
    edition: "pro_max",
    plan: "lifetime",
    features: ["pos.billing", "ecom.sync"],
    locked: false,
    lockedCapabilities: [...DEFAULT_LOCKED_CAPABILITIES],
    iat: 1796472000,
    exp: 1797076800,
  };

  const s1 = signLicenceToken(claims, { kid: "kn-2026-01", privateKey: kp1.privateKeyPem });
  const s2 = signLicenceToken(claims, { kid: "kn-2026-02", privateKey: kp2.privateKeyPem });
  assert.equal(s1.ok, true);
  assert.equal(s2.ok, true);
  if (!s1.ok || !s2.ok) return;

  const keyring = {
    "kn-2026-01": kp1.publicKeyPem,
    "kn-2026-02": kp2.publicKeyRawHex,
  };
  assert.equal(
    verifyLicenceToken(s1.token, { publicKeys: keyring, now: new Date("2026-12-05T13:00:00Z") }).ok,
    true,
  );
  assert.equal(
    verifyLicenceToken(s2.token, { publicKeys: keyring, now: new Date("2026-12-05T13:00:00Z") }).ok,
    true,
  );

  // Wrong signing key fails verification cleanly
  assert.equal(
    verifyLicenceToken(s1.token, {
      publicKeys: { "kn-2026-01": kp2.publicKeyPem },
      now: new Date("2026-12-05T13:00:00Z"),
    }).ok,
    false,
  );

  // Invalid private key rejected
  assert.equal(signLicenceToken(claims, { kid: "kn-2026-01", privateKey: "not-a-key" }).ok, false);
});
