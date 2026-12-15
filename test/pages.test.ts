import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { setup, ADMIN_PASSWORD } from "./helpers.ts";
import { hashPassword } from "../src/security.ts";

const REVIEWER = "revisor-de-prueba-123";
let base = "";
let server: any;
let ctx: Awaited<ReturnType<typeof setup>>;

before(async () => {
  ctx = await setup([], {
    REVIEWER_PASSWORD_HASH: hashPassword(REVIEWER), META_APP_SECRET: "meta-secreto",
    TIKTOK_VERIFY_FILENAME: "tiktokABC123.txt", TIKTOK_VERIFY_CONTENT: "tiktok-developers-site-verification=ABC123",
    TIKTOK_VERIFY_META: "META-TT", GOOGLE_SITE_VERIFICATION: "G-VERIF",
  });
  server = createApp(ctx.svc, ctx.scheduler).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  ctx.cfg.baseUrl = base;
});
after(async () => { server.close(); await ctx.db.close(); });

test("páginas públicas responden 200 sin sesión y son bilingües", async () => {
  for (const [p, es, en] of [["/", "publicar y programar", "publish and schedule"], ["/privacidad", "Política de privacidad", "Privacy Policy"], ["/privacy", "Limited Use", "Uso limitado"], ["/terminos", "Términos del servicio", "Terms of Service"], ["/terms", "Colombia", "Colombia"], ["/borrar-datos", "Cómo eliminar tus datos", "How to delete your data"], ["/data-deletion", "Desconectar", "Disconnect"]]) {
    const res = await fetch(base + p);
    const body = await res.text();
    assert.equal(res.status, 200, p);
    assert.ok(body.includes(es) || body.includes(en), p + " sin contenido esperado");
    assert.ok(body.includes("andromeda5292608@gmail.com"), p + " sin correo de contacto");
  }
  const home = await (await fetch(base + "/")).text();
  assert.ok(home.includes("tiktok-developers-site-verification") && home.includes("META-TT"));
  assert.ok(home.includes("google-site-verification") && home.includes("G-VERIF"));
  const panel = await fetch(base + "/app");
  assert.equal(panel.status, 200);
  assert.ok((await panel.text()).includes("/app.js"));
  assert.equal((await fetch(base + "/icono.png")).headers.get("content-type"), "image/png");
});

test("archivo de verificación de TikTok en la raíz y en los prefijos", async () => {
  for (const p of ["/tiktokABC123.txt", "/terms/tiktokABC123.txt", "/privacy/tiktokABC123.txt", "/terminos/tiktokABC123.txt"]) {
    const res = await fetch(base + p);
    assert.equal(res.status, 200, p);
    assert.equal(await res.text(), "tiktok-developers-site-verification=ABC123");
  }
  assert.equal((await fetch(base + "/otro.txt")).status, 404);
});

function signed(payload: any, secret: string) {
  const p = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(p).digest("base64url");
  return sig + "." + p;
}

test("Meta: callback de eliminación de datos borra la cuenta y entrega código", async () => {
  await ctx.svc.saveAccounts("facebook", [{ name: "Página X", handle: "@paginax", credentials: { pageId: "1", pageToken: "t", fbUserId: "999" } }]);
  await ctx.svc.saveAccounts("facebook", [{ name: "Página Y", handle: "@paginay", credentials: { pageId: "2", pageToken: "t", fbUserId: "111" } }]);
  const bad = await fetch(base + "/api/meta/data-deletion", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "signed_request=" + encodeURIComponent(signed({ user_id: "999" }, "otro")) });
  assert.equal(bad.status, 400);
  const res = await fetch(base + "/api/meta/data-deletion", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "signed_request=" + encodeURIComponent(signed({ algorithm: "HMAC-SHA256", user_id: "999", issued_at: 1 }, "meta-secreto")) });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.confirmation_code.startsWith("del_"));
  assert.equal(data.url, base + "/borrar-datos?codigo=" + data.confirmation_code);
  const names = (await ctx.svc.listAccounts()).map((a) => a.name);
  assert.ok(!names.includes("Página X") && names.includes("Página Y"));
  const status = await (await fetch(data.url)).text();
  assert.ok(status.includes("completada") && status.includes("1 cuenta"));
});

test("revisor: entra al panel pero no gestiona claves ni contraseña", async () => {
  const login = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: REVIEWER }) });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).role, "reviewer");
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const me = await (await fetch(base + "/api/me", { headers: { cookie } })).json();
  assert.equal(me.role, "reviewer");
  assert.equal((await fetch(base + "/api/accounts", { headers: { cookie } })).status, 200);
  const acc = await fetch(base + "/api/accounts", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ provider: "prueba", values: { nombre: "Revisor" } }) });
  assert.equal(acc.status, 200);
  assert.equal((await fetch(base + "/api/keys", { headers: { cookie } })).status, 403);
  assert.equal((await fetch(base + "/api/keys", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: "{}" })).status, 403);
  assert.equal((await fetch(base + "/api/password", { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ current: REVIEWER, next: "x".repeat(12) }) })).status, 403);
  const admin = await fetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: ADMIN_PASSWORD }) });
  assert.equal((await admin.json()).role, "admin");
});

test("TikTok: contenido de marca no puede ser privado", async () => {
  const [acc] = await ctx.svc.saveAccounts("tiktok", [{ name: "tt", handle: "tt1", credentials: {} }]);
  await assert.rejects(ctx.svc.createPost({ text: "x", accountIds: [acc.id], media: ["https://x/v.mp4"], options: { tiktok: { privacy_level: "SELF_ONLY", brand_content: true } } }), (e: any) => e.details.some((d: string) => /marca/.test(d)));
  const ok = await ctx.svc.createPost({ text: "x", accountIds: [acc.id], media: ["https://x/v.mp4"], scheduledAt: new Date(Date.now() + 3600_000).toISOString(), options: { tiktok: { privacy_level: "PUBLIC_TO_EVERYONE", allow_comment: true } } });
  assert.equal(ok.options.tiktok.privacy_level, "PUBLIC_TO_EVERYONE");
});
