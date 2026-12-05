import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, verifyPassword } from "../lib/password.ts";
import { mayManage, parseNewStaff, type Actor } from "../lib/staff.ts";

test("a password is stored as a salted scrypt hash, never in plain text", async () => {
  const password = "correct horse battery";

  const first = await hashPassword(password);
  const second = await hashPassword(password);

  assert.match(first, /^scrypt\$32768\$8\$3\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{88}$/);
  assert.ok(!first.includes(password));
  assert.notEqual(first, second, "each hash has its own salt");
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password, second), true);
  assert.equal(await verifyPassword("correct horse batterz", first), false);
});

test("a stored value that is not a scrypt hash never matches", async () => {
  for (const stored of ["", "secret", "scrypt$1$1$1$$", "scrypt$3$8$1$c2FsdA==$aGFzaA==", "md5$a$b$c$d$e"]) {
    assert.equal(await verifyPassword("secret", stored), false, stored);
  }
});

test("new staff input is checked and the username is lower-cased", () => {
  const good = { username: " Nimal.P ", name: " Nimal ", role: "admin", password: "twelve-chars!" };

  assert.deepEqual(parseNewStaff(good), {
    ok: true,
    staff: { username: "nimal.p", name: "Nimal", role: "admin", password: "twelve-chars!" },
  });
  for (const changes of [{ username: "ab" }, { username: "a b c" }, { name: "  " }, { role: "root" }, { password: "short" }]) {
    assert.equal(parseNewStaff({ ...good, ...changes }).ok, false, JSON.stringify(changes));
  }
  assert.equal(parseNewStaff(null).ok, false);
});

test("only owners and admins manage accounts, and only owners touch owners", () => {
  const actor = (role: Actor["role"]): Actor => ({ id: "x", role });

  assert.deepEqual(
    (["break-glass", "owner", "admin", "staff"] as const).map((role) => [
      role,
      mayManage(actor(role), "owner"),
      mayManage(actor(role), "staff"),
    ]),
    [
      ["break-glass", true, true],
      ["owner", true, true],
      ["admin", false, true],
      ["staff", false, false],
    ],
  );
});
