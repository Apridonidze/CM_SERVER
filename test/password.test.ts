import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, validatePassword, verifyPassword } from "../src/auth/password.js";

test("password hashes are salted and verify without storing plaintext", async () => {
  const password = "correct horse battery staple";
  const first = await hashPassword(password);
  const second = await hashPassword(password);
  assert.notEqual(first, second);
  assert.equal(first.includes(password), false);
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword("incorrect password value", first), false);
});

test("password policy rejects short and oversized passwords", () => {
  assert.throws(() => validatePassword("too-short"), /12 and 128/);
  assert.throws(() => validatePassword("x".repeat(129)), /12 and 128/);
});

test("unknown accounts still execute dummy password verification", async () => {
  assert.equal(await verifyPassword("some attempted password"), false);
});
