import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, signSession, verifySession, encrypt, decrypt, generateApiKey, sha256 } from "../src/security.ts";

test("contraseñas con scrypt", () => {
  const h = hashPassword("secreto-largo");
  assert.ok(h.startsWith("scrypt$"));
  assert.equal(verifyPassword("secreto-largo", h), true);
  assert.equal(verifyPassword("otra", h), false);
  assert.equal(verifyPassword("x", undefined), false);
});

test("sesión firmada: válida, vencida, alterada y versión", () => {
  const t = signSession("k", "v1", 1000, 0);
  assert.equal(verifySession("k", t, "v1", 500), true);
  assert.equal(verifySession("k", t, "v1", 2000), false);
  assert.equal(verifySession("k", t, "v2", 500), false);
  assert.equal(verifySession("otra", t, "v1", 500), false);
  assert.equal(verifySession("k", t.slice(0, -2) + "xx", "v1", 500), false);
});

test("cifrado de credenciales", () => {
  const c = encrypt("llave", "{\"a\":1}");
  assert.notEqual(c, "{\"a\":1}");
  assert.equal(decrypt("llave", c), "{\"a\":1}");
  assert.throws(() => decrypt("otra", c));
});

test("claves API con hash", () => {
  const k = generateApiKey();
  assert.ok(k.key.startsWith("pk_") && k.key.length > 40);
  assert.equal(k.hash, sha256(k.key));
  assert.equal(k.prefix, k.key.slice(0, 10));
});
