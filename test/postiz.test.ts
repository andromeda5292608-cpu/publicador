import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { setup, BOOT_KEY } from "./helpers.ts";
import { PostizClient } from "../src/postiz.ts";

// Postiz simulado
const mock = {
  integrations: [
    { id: "int_fb", name: "Mi Página", identifier: "facebook", picture: "https://uploads.postiz.com/fb.jpg", profile: "mipagina", disabled: false },
    { id: "int_ig", name: "mi.instagram", identifier: "instagram", disabled: false },
    { id: "int_yt", name: "Mi Canal", identifier: "youtube", disabled: false },
    { id: "int_tt", name: "Mi TikTok", identifier: "tiktok", disabled: false },
    { id: "int_x", name: "No usar", identifier: "x", disabled: false },
  ] as any[],
  created: [] as any[],
  deleted: [] as string[],
  uploads: 0,
  posts: new Map<string, any>(),
  connectBodies: [] as any[],
  fail401Subscription: false,
  n: 0,
};
let mockServer: http.Server;
let mockUrl = "";

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => { const chunks: Buffer[] = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => resolve(Buffer.concat(chunks))); });
}

before(async () => {
  mockServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://x");
    const send = (code: number, data: any) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (req.headers.authorization !== "clave-postiz-prueba") return send(401, { msg: "Invalid API key" });
    if (mock.fail401Subscription) return send(401, { msg: "No subscription found" });
    if (req.method === "GET" && url.pathname === "/integrations") return send(200, mock.integrations);
    if (req.method === "POST" && url.pathname === "/integrations/connect") {
      const b = JSON.parse((await readBody(req)).toString());
      mock.connectBodies.push(b);
      return send(201, { url: "https://platform.postiz.com/integrations/connect/abc123" });
    }
    if (req.method === "POST" && url.pathname === "/upload") { await readBody(req); mock.uploads++; return send(200, { id: "m" + mock.uploads, path: "https://uploads.postiz.com/m" + mock.uploads + ".png" }); }
    if (req.method === "POST" && url.pathname === "/posts") {
      const b = JSON.parse((await readBody(req)).toString());
      mock.created.push(b);
      const out = b.posts.map((p: any) => { const id = "pz_" + (++mock.n); mock.posts.set(id, { id, state: b.type === "draft" ? "DRAFT" : "QUEUE", integration: { id: p.integration.id } }); return { postId: id, integration: p.integration.id }; });
      return send(200, out);
    }
    if (req.method === "GET" && url.pathname === "/posts") return send(200, { posts: [...mock.posts.values()] });
    const del = url.pathname.match(/^\/posts\/(.+)$/);
    if (req.method === "DELETE" && del) { mock.deleted.push(del[1]); mock.posts.delete(del[1]); return send(200, { id: del[1] }); }
    send(404, { message: "no" });
  });
  mockServer.listen(0);
  await new Promise((r) => mockServer.once("listening", r));
  mockUrl = "http://127.0.0.1:" + (mockServer.address() as AddressInfo).port;
});
after(() => { mockServer.close(); });

async function start() {
  const ctx = await setup();
  ctx.svc.setPostizClient(new PostizClient("clave-postiz-prueba", { base: mockUrl }));
  const app = createApp(ctx.svc, ctx.scheduler);
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  ctx.cfg.baseUrl = base;
  return { ...ctx, base, server, close: async () => { server.close(); await ctx.db.close(); } };
}
async function api(base: string, method: string, path: string, body?: any) {
  const res = await fetch(base + path, { method, headers: { "content-type": "application/json", authorization: "Bearer " + BOOT_KEY }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) as any };
}

test("Postiz: sincroniza canales como cuentas (sin X) con red, nombre, avatar y marca vía Postiz", async () => {
  const t = await start();
  try {
    const s = await api(t.base, "POST", "/api/postiz/sync");
    assert.equal(s.status, 200);
    assert.equal(s.data.agregadas, 4);
    assert.equal(s.data.omitidas_x, 1);
    const list = (await api(t.base, "GET", "/api/accounts")).data;
    const fb = list.find((a: any) => a.network === "facebook");
    assert.ok(fb.id.startsWith("acc_"));
    assert.equal(fb.via, "postiz");
    assert.equal(fb.providerName, "Facebook (vía Postiz)");
    assert.equal(fb.avatar, "https://uploads.postiz.com/fb.jpg");
    assert.equal(fb.name, "Mi Página");
    assert.ok(!list.some((a: any) => a.network === "x"));
    // segunda sincronización no duplica
    const s2 = await api(t.base, "POST", "/api/postiz/sync");
    assert.equal(s2.data.agregadas, 0);
    assert.equal(s2.data.actualizadas, 4);
    // canal quitado en Postiz desaparece
    mock.integrations = mock.integrations.filter((i) => i.id !== "int_ig");
    const s3 = await api(t.base, "POST", "/api/postiz/sync");
    assert.equal(s3.data.quitadas, 1);
    mock.integrations.push({ id: "int_ig", name: "mi.instagram", identifier: "instagram", disabled: false });
  } finally { await t.close(); }
});

test("Postiz: enlace para conectar una red con retorno al panel", async () => {
  const t = await start();
  try {
    const r = await api(t.base, "POST", "/api/postiz/connect", { network: "facebook" });
    // requiere sesión del panel
    assert.equal(r.status, 401);
    const login = await fetch(t.base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "clave-de-prueba-123" }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const ok = await fetch(t.base + "/api/postiz/connect", { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ network: "instagram" }) });
    assert.equal(ok.status, 200);
    assert.match(((await ok.json()) as any).url, /^https:\/\/platform\.postiz\.com\/integrations\/connect\//);
    const last = mock.connectBodies.at(-1);
    assert.equal(last.integration, "instagram");
    assert.equal(last.redirectUrl, t.base + "/postiz/retorno?red=instagram");
    const bad = await fetch(t.base + "/api/postiz/connect", { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ network: "x" }) });
    assert.equal(bad.status, 400);
  } finally { await t.close(); }
});

test("Postiz: programar, estado y cancelar borran en Postiz", async () => {
  const t = await start();
  try {
    await api(t.base, "POST", "/api/postiz/sync");
    const accs = (await api(t.base, "GET", "/api/accounts")).data;
    const fb = accs.find((a: any) => a.network === "facebook");
    const yt = accs.find((a: any) => a.network === "youtube");
    const media = await api(t.base, "POST", "/api/media", { base64: Buffer.from("video").toString("base64"), mime: "video/mp4", filename: "v.mp4" });
    const when = new Date(Date.now() + 3 * 86400_000).toISOString();
    const before = mock.created.length;
    const uploadsBefore = mock.uploads;
    const p = await api(t.base, "POST", "/api/posts", { text: "Título del video\nDescripción", accountIds: [fb.id, yt.id], mediaIds: [media.data.id], scheduledAt: when });
    assert.equal(p.status, 201, JSON.stringify(p.data));
    assert.equal(p.data.status, "scheduled");
    assert.equal(mock.created.length, before + 2);
    assert.equal(mock.uploads, uploadsBefore + 1, "el video se sube una sola vez y se reutiliza");
    const ytCall = mock.created.slice(before).find((c) => c.posts[0].settings.__type === "youtube");
    assert.equal(ytCall.type, "schedule");
    assert.equal(new Date(ytCall.date).toISOString(), when);
    assert.equal(ytCall.posts[0].settings.title, "Título del video");
    assert.equal(ytCall.posts[0].settings.type, "public");
    assert.equal(ytCall.posts[0].value[0].image.length, 1);
    assert.ok(p.data.targets.every((x: any) => x.status === "queued" && x.remote_id && x.via === "postiz"));

    // el programador propio no vuelve a enviar
    await t.scheduler.tick(new Date(Date.now() + 4 * 86400_000));
    assert.equal(mock.created.length, before + 2);

    // estado publicado en Postiz
    const fbT = p.data.targets.find((x: any) => x.account_id === fb.id);
    mock.posts.get(fbT.remote_id).state = "PUBLISHED";
    mock.posts.get(fbT.remote_id).releaseURL = "https://facebook.com/post/1";
    await t.svc.postiz.refreshStatuses(true);
    const g = (await api(t.base, "GET", "/api/posts/" + p.data.id)).data;
    assert.equal(g.targets.find((x: any) => x.account_id === fb.id).url, "https://facebook.com/post/1");

    // editar hora: borra en Postiz y vuelve a enviar
    const delBefore = mock.deleted.length;
    const newWhen = new Date(Date.now() + 5 * 86400_000).toISOString();
    const ed = await api(t.base, "PATCH", "/api/posts/" + p.data.id, { scheduledAt: newWhen, text: "Otro texto" });
    assert.equal(ed.status, 409, "ya se publicó en Facebook: no editable");
    void delBefore;

    // otra programada para cancelar
    const p2 = await api(t.base, "POST", "/api/posts", { text: "Programada 2", accountIds: [fb.id], scheduledAt: when });
    const rid = p2.data.targets[0].remote_id;
    const c = await api(t.base, "POST", "/api/posts/" + p2.data.id + "/cancel");
    assert.equal(c.status, 200, JSON.stringify(c.data));
    assert.equal(c.data.status, "cancelled");
    assert.ok(mock.deleted.includes(rid));
  } finally { await t.close(); }
});

test("Postiz: editar una programada y publicar ya con TikTok por defecto", async () => {
  const t = await start();
  try {
    await api(t.base, "POST", "/api/postiz/sync");
    const accs = (await api(t.base, "GET", "/api/accounts")).data;
    const fb = accs.find((a: any) => a.network === "facebook");
    const tt = accs.find((a: any) => a.network === "tiktok");
    const when = new Date(Date.now() + 2 * 86400_000).toISOString();
    const p = await api(t.base, "POST", "/api/posts", { text: "Original", accountIds: [fb.id], scheduledAt: when });
    const rid = p.data.targets[0].remote_id;
    const ed = await api(t.base, "PATCH", "/api/posts/" + p.data.id, { text: "Editado" });
    assert.equal(ed.status, 200, JSON.stringify(ed.data));
    assert.equal(ed.data.text, "Editado");
    assert.ok(mock.deleted.includes(rid));
    assert.notEqual(ed.data.targets[0].remote_id, rid);
    assert.equal(mock.created.at(-1).posts[0].value[0].content, "Editado");

    const noVideo = await api(t.base, "POST", "/api/posts", { text: "sin video", accountIds: [tt.id] });
    assert.equal(noVideo.status, 400);
    const vid = await api(t.base, "POST", "/api/media", { base64: Buffer.from("video2").toString("base64"), mime: "video/mp4", filename: "v2.mp4" });
    const now = await api(t.base, "POST", "/api/posts", { text: "TikTok ya", accountIds: [tt.id], mediaIds: [vid.data.id] });
    assert.equal(now.status, 201, JSON.stringify(now.data));
    const call = mock.created.at(-1);
    assert.equal(call.type, "now");
    assert.deepEqual(call.posts[0].settings, { __type: "tiktok", privacy_level: "PUBLIC_TO_EVERYONE", duet: false, stitch: false, comment: true, autoAddMusic: "no", brand_content_toggle: false, brand_organic_toggle: false, content_posting_method: "DIRECT_POST" });
    assert.equal(now.data.targets[0].status, "publishing");
  } finally { await t.close(); }
});

test("Postiz: errores claros en español (sin suscripción) y MCP lista cuentas vía Postiz", async () => {
  const t = await start();
  try {
    mock.fail401Subscription = true;
    const s = await api(t.base, "POST", "/api/postiz/sync");
    assert.equal(s.status, 502);
    assert.match(s.data.error, /suscripción activa/);
    const st = await api(t.base, "GET", "/api/postiz/status");
    assert.match(st.data.ultimo_error, /suscripción/);
    // listar cuentas no falla aunque Postiz falle
    await t.svc.setSetting("postiz_last_sync_attempt", "");
    assert.equal((await api(t.base, "GET", "/api/accounts")).status, 200);
    mock.fail401Subscription = false;

    const mcp = async (method: string, params: any = {}) => {
      const res = await fetch(t.base + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + BOOT_KEY }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      return (await res.json() as any).result;
    };
    await mcp("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    const tools = (await mcp("tools/list")).tools;
    const la = tools.find((x: any) => x.name === "list_accounts");
    assert.match(la.description, /Postiz/);
    const sync = await mcp("tools/call", { name: "sync_postiz", arguments: {} });
    assert.ok(!sync.isError, JSON.stringify(sync));
    const list = JSON.parse((await mcp("tools/call", { name: "list_accounts", arguments: {} })).content[0].text);
    const ig = list.find((a: any) => a.red === "Instagram" && a.via === "postiz");
    assert.ok(ig, JSON.stringify(list));
    const created = await mcp("tools/call", { name: "create_post", arguments: { text: "Hola IG", account_ids: [ig.id], media_urls: [], scheduled_at: new Date(Date.now() + 86400_000).toISOString(), postiz: { instagram: { post_type: "story" } } } });
    assert.ok(created.isError, "Instagram necesita imagen");
  } finally { await t.close(); }
});
