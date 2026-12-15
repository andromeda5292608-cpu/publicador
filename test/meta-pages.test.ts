import { test, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { setup, ADMIN_PASSWORD } from "./helpers.ts";
import { facebookProvider } from "../src/providers/meta.ts";
import { listAllFacebookPages } from "../src/providers/meta-pages.ts";
import { encrypt } from "../src/security.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const G = "https://graph.facebook.com/v23.0";
const calls: string[] = [];

// Graph API simulada con paginación.
function mockGraph(opts: { businessFails?: boolean } = {}) {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = String(input);
    if (!url.startsWith("https://graph.facebook.com")) return realFetch(input, init);
    calls.push(url);
    const u = new URL(url);
    const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const path = u.pathname.replace(/^\/v[\d.]+\//, "/");
    if (path === "/oauth/access_token") return json({ access_token: u.searchParams.get("fb_exchange_token") ? "LONG" : "SHORT" });
    if (path === "/me") return json({ id: "u1" });
    if (path === "/me/accounts") {
      if (!u.searchParams.get("after")) return json({ data: [
        { id: "p1", name: "Página Uno", username: "uno", access_token: "T1", picture: { data: { url: "https://pic/p1" } }, instagram_business_account: { id: "ig1", username: "ig_uno" } },
        { id: "p2", name: "Página Dos", access_token: "T2" },
      ], paging: { next: G + "/me/accounts?after=A2&access_token=LONG" } });
      return json({ data: [{ id: "p3", name: "Página Tres", access_token: "T3" }] });
    }
    if (path === "/me/businesses") {
      if (opts.businessFails) return json({ error: { message: "(#100) Requires business_management permission" } }, 403);
      return json({ data: [{ id: "b1", name: "Mi Portafolio" }] });
    }
    if (path === "/b1/owned_pages") return json({ data: [{ id: "p2", name: "Página Dos" }, { id: "p4", name: "Página Cuatro" }] });
    if (path === "/b1/client_pages") return json({ data: [{ id: "p5", name: "Página Cliente", access_token: "T5", instagram_business_account: { id: "ig5", username: "ig_cinco" } }] });
    if (path === "/p4") return json({ access_token: "T4" });
    if (/^\/ig\d+\/media$/.test(path)) return json({ id: "c1" });
    if (/^\/ig\d+\/media_publish$/.test(path)) return json({ id: "pub1" });
    if (path === "/c1") return json({ status_code: "FINISHED" });
    if (path === "/pub1") return json({ permalink: "https://instagram.com/p/x" });
    return json({ error: { message: "ruta no simulada " + path } }, 400);
  }) as any;
}

test("Facebook: lista todas las páginas con paginación y las de Business Manager, con Instagram vinculado", async () => {
  mockGraph();
  const { pages, notes } = await listAllFacebookPages(G, "LONG");
  assert.deepEqual(pages.map((p) => p.id).sort(), ["p1", "p2", "p3", "p4", "p5"]);
  assert.equal(pages.find((p) => p.id === "p3")!.accessToken, "T3", "página de la segunda página de resultados");
  assert.equal(pages.find((p) => p.id === "p4")!.accessToken, "T4", "token pedido aparte para página del portafolio");
  assert.equal(pages.find((p) => p.id === "p4")!.business, "Mi Portafolio");
  assert.equal(pages.find((p) => p.id === "p1")!.instagram!.username, "ig_uno");
  assert.equal(pages.find((p) => p.id === "p5")!.instagram!.id, "ig5");
  assert.equal(pages.find((p) => p.id === "p2")!.accessToken, "T2");
  assert.equal(notes.length, 0);
});

test("Facebook: si business_management no está concedido, sigue con /me/accounts", async () => {
  mockGraph({ businessFails: true });
  const { pages, notes } = await listAllFacebookPages(G, "LONG");
  assert.deepEqual(pages.map((p) => p.id).sort(), ["p1", "p2", "p3"]);
  assert.equal(notes.length, 1);
});

test("Facebook: el diálogo pide de nuevo los permisos (auth_type=rerequest) y los de Instagram", () => {
  const url = new URL(facebookProvider.authUrl!({ redirectUri: "https://x/oauth/callback/facebook", state: "s", env: { META_APP_ID: "123" } }));
  assert.equal(url.searchParams.get("auth_type"), "rerequest");
  const scope = url.searchParams.get("scope")!;
  for (const s of ["pages_show_list", "pages_manage_posts", "business_management", "instagram_basic", "instagram_content_publish"]) assert.ok(scope.includes(s), s);
  const url2 = new URL(facebookProvider.authUrl!({ redirectUri: "https://x/cb", state: "s", env: { META_APP_ID: "123", META_LOGIN_CONFIG_ID: "cfg9" } }));
  assert.equal(url2.searchParams.get("config_id"), "cfg9");
});

let base = "";
let server: any;
let ctx: Awaited<ReturnType<typeof setup>>;
let cookie = "";

before(async () => {
  ctx = await setup([], { META_APP_ID: "123", META_APP_SECRET: "sec" });
  server = createApp(ctx.svc, ctx.scheduler).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  ctx.cfg.baseUrl = base;
  const login = await realFetch(base + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: ADMIN_PASSWORD }) });
  cookie = login.headers.get("set-cookie")!.split(";")[0];
});
after(async () => { server.close(); await ctx.db.close(); });

test("Facebook: tras iniciar sesión se muestra la selección y solo se guardan las páginas elegidas, cada una con su token", async () => {
  mockGraph();
  const start = await realFetch(base + "/oauth/start/facebook", { headers: { cookie }, redirect: "manual" });
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const cb = await realFetch(base + "/oauth/callback/facebook?code=CODE&state=" + state, { headers: { cookie }, redirect: "manual" });
  const loc = cb.headers.get("location")!;
  assert.match(loc, /^\/app#elegir-paginas\?sel=sel_/);
  assert.equal((await ctx.svc.listAccounts({ sync: false })).filter((a: any) => a.provider === "facebook").length, 0, "todavía no se guarda nada");
  const sel = new URLSearchParams(loc.split("?")[1]).get("sel")!;

  const list = await realFetch(base + "/api/meta/pages/" + sel, { headers: { cookie } });
  assert.equal(list.status, 200);
  const data: any = await list.json();
  assert.equal(data.pages.length, 5);
  assert.ok(!JSON.stringify(data).includes("T1"), "no se exponen tokens de página");
  assert.equal((await realFetch(base + "/api/meta/pages/" + sel)).status, 401);

  const save = await realFetch(base + "/api/meta/pages/" + sel, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ facebook: ["p1", "p4"], instagram: ["ig5"] }) });
  assert.equal(save.status, 200);
  const saved: any = await save.json();
  assert.deepEqual(saved.facebook.sort(), ["Página Cuatro", "Página Uno"]);
  assert.deepEqual(saved.instagram, ["ig_cinco"]);
  const accs = await ctx.svc.listAccounts({ sync: false });
  const p4 = accs.find((a: any) => a.provider === "facebook" && a.name === "Página Cuatro");
  const s4 = await ctx.svc.accountSecrets(p4.id);
  assert.equal(s4!.credentials.pageToken, "T4");
  assert.equal(s4!.credentials.pageId, "p4");
  const ig = accs.find((a: any) => a.provider === "instagram");
  const si = await ctx.svc.accountSecrets(ig.id);
  assert.equal(si!.credentials.igUserId, "ig5");
  assert.equal(si!.credentials.pageToken, "T5");
  assert.ok(!accs.some((a: any) => a.name === "Página Dos"));
  // la selección se borra al usarla
  assert.equal((await realFetch(base + "/api/meta/pages/" + sel, { headers: { cookie } })).status, 404);
});

test("Instagram vinculado a página: publica con graph.facebook.com y el token de la página", async () => {
  mockGraph();
  calls.length = 0;
  const { instagramProvider } = await import("../src/providers/meta.ts");
  const r = await instagramProvider.publish({ text: "Hola", media: [{ url: "https://x/a.jpg", type: "image" }], credentials: { igUserId: "ig5", pageToken: "T5", via: "facebook" }, settings: {}, idempotencyKey: "k", env: {}, fetchMedia: async () => ({ data: Buffer.from("x"), mime: "image/jpeg", filename: "a.jpg" }) });
  assert.equal(r.id, "pub1");
  assert.ok(calls.some((c) => c.includes("/ig5/media")), JSON.stringify(calls));
});
void encrypt;
