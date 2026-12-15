import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { setup, ADMIN_PASSWORD, BOOT_KEY } from "./helpers.ts";

let base = "";
let server: any;
let ctx: Awaited<ReturnType<typeof setup>>;

before(async () => {
  ctx = await setup();
  const app = createApp(ctx.svc, ctx.scheduler);
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  ctx.cfg.baseUrl = base;
});
after(async () => { server.close(); await ctx.db.close(); });

async function j(method: string, path: string, opts: { body?: any; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(opts.headers || {}) }, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch { /* texto */ }
  return { status: res.status, data, headers: res.headers };
}

test("login: contraseña incorrecta y correcta", async () => {
  assert.equal((await j("GET", "/api/accounts")).status, 401);
  assert.equal((await j("POST", "/api/login", { body: { password: "mala" } })).status, 401);
  const ok = await j("POST", "/api/login", { body: { password: ADMIN_PASSWORD } });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get("set-cookie")!.split(";")[0];
  const me = await j("GET", "/api/me", { headers: { cookie } });
  assert.equal(me.data.loggedIn, true);
  // Crear clave (solo con sesión) y usarla
  const k = await j("POST", "/api/keys", { headers: { cookie }, body: { name: "Pruebas" } });
  assert.ok(k.data.key.startsWith("pk_"));
  const list = await j("GET", "/api/accounts", { headers: { authorization: "Bearer " + k.data.key } });
  assert.equal(list.status, 200);
  // Con clave API no se pueden crear claves
  assert.equal((await j("POST", "/api/keys", { headers: { authorization: "Bearer " + k.data.key }, body: {} })).status, 401);
  // Origen ajeno con sesión: bloqueado
  assert.equal((await j("POST", "/api/keys", { headers: { cookie, origin: "https://malo.example" }, body: {} })).status, 403);
});

test("API REST: conectar prueba, subir medio, publicar ya y programar", async () => {
  const login = await j("POST", "/api/login", { body: { password: ADMIN_PASSWORD } });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const acc = await j("POST", "/api/accounts", { headers: { cookie }, body: { provider: "prueba", values: { nombre: "Demo API" } } });
  assert.equal(acc.status, 200);
  const auth = { authorization: "Bearer " + BOOT_KEY };
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const up = await fetch(base + "/api/media?filename=logo.png", { method: "POST", headers: { ...auth, "content-type": "image/png" }, body: png });
  const media = await up.json();
  assert.equal(up.status, 200);
  assert.equal(media.type, "image");
  const served = await fetch(media.url);
  assert.equal(served.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);

  const now = await j("POST", "/api/posts", { headers: auth, body: { text: "Ya", accountIds: [acc.data.id], mediaIds: [media.id] } });
  assert.equal(now.status, 201);
  assert.equal(now.data.status, "published");
  assert.equal(now.data.source, "api");

  const later = await j("POST", "/api/posts", { headers: auth, body: { text: "Luego", accountIds: [acc.data.id], scheduledAt: "2026-12-31T23:00" } });
  // Si la fecha ya pasó, se publica de una; si no, queda programada.
  assert.ok(["scheduled", "published"].includes(later.data.status));
  const bad = await j("POST", "/api/posts", { headers: auth, body: { text: "", accountIds: [acc.data.id] } });
  assert.equal(bad.status, 400);
  assert.ok(bad.data.details.length);
  const list = await j("GET", "/api/posts?status=published", { headers: auth });
  assert.ok(list.data.some((p: any) => p.id === now.data.id));
});

test("cron: requiere secreto", async () => {
  assert.equal((await j("POST", "/api/cron/tick")).status, 401);
  const r = await j("POST", "/api/cron/tick", { headers: { "x-cron-secret": "cron-secreto" } });
  assert.equal(r.status, 200);
  assert.equal(typeof r.data.processed, "number");
});

async function mcp(body: any, key: string | null = BOOT_KEY) {
  const res = await fetch(base + "/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(key ? { authorization: "Bearer " + key } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

test("MCP: autenticación, herramientas y crear/programar/cancelar", async () => {
  assert.equal((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null)).status, 401);
  assert.equal((await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "pk_mala")).status, 401);
  const init = await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  assert.equal(init.status, 200);
  assert.equal(init.data.result.serverInfo.name, "publicador-empresa-inteligente");
  const tools = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = tools.data.result.tools.map((t: any) => t.name).sort();
  assert.deepEqual(names, ["cancel_post", "create_post", "get_post", "list_accounts", "list_posts", "sync_postiz", "upload_media"]);

  const call = async (name: string, args: any) => {
    const r = await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name, arguments: args } });
    return { isError: !!r.data.result.isError, text: r.data.result.content[0].text };
  };
  const accounts = JSON.parse((await call("list_accounts", {})).text);
  assert.ok(accounts.length >= 1);
  const when = new Date(Date.now() + 2 * 3600_000).toISOString();
  const created = JSON.parse((await call("create_post", { text: "Desde MCP", account_ids: [accounts[0].id], scheduled_at: when })).text);
  assert.equal(created.status, "scheduled");
  assert.equal(created.source, "mcp");
  const listed = JSON.parse((await call("list_posts", { status: "scheduled" })).text);
  assert.ok(listed.some((p: any) => p.id === created.id));
  const cancelled = JSON.parse((await call("cancel_post", { id: created.id })).text);
  assert.equal(cancelled.status, "cancelled");
  const now = JSON.parse((await call("create_post", { text: "Ya desde MCP", account_ids: [accounts[0].id] })).text);
  assert.equal(now.status, "published");
  const bad = await call("create_post", { text: "x", account_ids: ["acc_noexiste"] });
  assert.equal(bad.isError, true);
  const media = JSON.parse((await call("upload_media", { base64: Buffer.from("GIF89a").toString("base64"), filename: "a.gif", mime_type: "image/gif" })).text);
  assert.ok(media.id.startsWith("med_"));
});
