import express from "express";
import type { Request, Response, NextFunction } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Service } from "./service.ts";
import { UserError } from "./service.ts";
import type { Scheduler } from "./scheduler.ts";
import { createMcpServer, publishSoon } from "./mcp.ts";
import crypto from "node:crypto";
import { hashPassword, newId, readSession, safeEqual, signSession, verifyPassword } from "./security.ts";
import { homePage, privacyPage, termsPage, deletionPage } from "./pages.ts";
import { tiktokCreatorInfo } from "./providers/tiktok.ts";
import { listAllFacebookPages } from "./providers/meta-pages.ts";
import { api as graphApi, requireEnv } from "./providers/http.ts";
import { encrypt, decrypt } from "./security.ts";

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");

function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function apiKeyFrom(req: Request): string | undefined {
  const h = req.headers.authorization;
  if (h && /^bearer /i.test(h)) return h.slice(7).trim();
  const x = req.headers["x-api-key"];
  if (typeof x === "string") return x.trim();
  const q = req.query.api_key;
  if (typeof q === "string") return q;
  return undefined;
}

// Límite simple de intentos de inicio de sesión por IP.
const loginFails = new Map<string, { n: number; until: number }>();

export function createApp(svc: Service, scheduler: Scheduler) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  const secure = svc.cfg.baseUrl.startsWith("https://");
  const baseOrigin = new URL(svc.cfg.baseUrl).origin;

  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };

  async function sessionRole(req: Request): Promise<"admin" | "reviewer" | null> {
    const p = readSession(svc.cfg.sessionSecret, cookies(req).sid);
    if (!p) return null;
    const role = p.r === "reviewer" ? "reviewer" : "admin";
    if (p.v !== (await svc.sessionVersion(role))) return null;
    return role;
  }
  async function sessionOk(req: Request) {
    return (await sessionRole(req)) !== null;
  }

  // Sesión del panel (admin o revisor) o clave API. adminOnly: solo el administrador.
  const guard = (opts: { sessionOnly?: boolean; adminOnly?: boolean } = {}) => (req: Request, res: Response, next: NextFunction) => {
    (async () => {
      const role = await sessionRole(req);
      if (role) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== baseOrigin) {
          res.status(403).json({ error: "Origen no permitido" });
          return;
        }
        if (opts.adminOnly && role !== "admin") {
          res.status(403).json({ error: "Solo el administrador puede hacer esto" });
          return;
        }
        res.locals.auth = "session";
        res.locals.role = role;
        return next();
      }
      if (!opts.sessionOnly && !opts.adminOnly && (await svc.verifyApiKey(apiKeyFrom(req)))) {
        res.locals.auth = "apikey";
        return next();
      }
      res.status(401).json({ error: opts.sessionOnly || opts.adminOnly ? "Inicia sesión en el panel" : "Falta una sesión o una clave API válida" });
    })().catch(next);
  };

  app.get("/api/health", (_req, res) => { res.json({ ok: true }); });

  // ---------- sesión ----------
  app.post("/api/login", express.json(), wrap(async (req, res) => {
    const ip = req.ip || "?";
    const f = loginFails.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) { res.status(429).json({ error: "Demasiados intentos. Espera 15 minutos." }); return; }
    const hash = await svc.adminPasswordHash();
    if (!hash) { res.status(503).json({ error: "No hay contraseña de administrador configurada (ADMIN_PASSWORD_HASH)" }); return; }
    const pw = String(req.body?.password || "");
    let role: "admin" | "reviewer" | null = null;
    if (verifyPassword(pw, hash)) role = "admin";
    else if (svc.cfg.reviewerPasswordHash && verifyPassword(pw, svc.cfg.reviewerPasswordHash)) role = "reviewer";
    if (!role) {
      const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + 15 * 60_000 };
      cur.n++;
      loginFails.set(ip, cur);
      res.status(401).json({ error: "Contraseña incorrecta / Wrong password" });
      return;
    }
    loginFails.delete(ip);
    const token = signSession(svc.cfg.sessionSecret, await svc.sessionVersion(role), undefined, undefined, role);
    res.setHeader("set-cookie", "sid=" + token + "; HttpOnly; Path=/; SameSite=Lax; Max-Age=1209600" + (secure ? "; Secure" : ""));
    res.json({ ok: true, role });
  }));
  app.post("/api/logout", (_req, res) => {
    res.setHeader("set-cookie", "sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" + (secure ? "; Secure" : ""));
    res.json({ ok: true });
  });
  app.get("/api/me", wrap(async (req, res) => { const role = await sessionRole(req); res.json({ loggedIn: !!role, role, baseUrl: svc.cfg.baseUrl }); }));
  app.post("/api/password", guard({ adminOnly: true }), express.json(), wrap(async (req, res) => {
    const { current, next } = req.body || {};
    if (!verifyPassword(String(current || ""), await svc.adminPasswordHash())) throw new UserError("La contraseña actual no es correcta", 401);
    if (!next || String(next).length < 10) throw new UserError("La nueva contraseña debe tener al menos 10 caracteres");
    await svc.setSetting("admin_password_hash", hashPassword(String(next)));
    const token = signSession(svc.cfg.sessionSecret, await svc.sessionVersion());
    res.setHeader("set-cookie", "sid=" + token + "; HttpOnly; Path=/; SameSite=Lax; Max-Age=1209600" + (secure ? "; Secure" : ""));
    res.json({ ok: true });
  }));

  // ---------- claves API (solo panel) ----------
  app.get("/api/keys", guard({ adminOnly: true }), wrap(async (_req, res) => { res.json(await svc.listApiKeys()); }));
  app.post("/api/keys", guard({ adminOnly: true }), express.json(), wrap(async (req, res) => { res.json(await svc.createApiKey(String(req.body?.name || "Clave"))); }));
  app.delete("/api/keys/:id", guard({ adminOnly: true }), wrap(async (req, res) => { await svc.revokeApiKey(String(req.params.id)); res.json({ ok: true }); }));

  // ---------- redes y cuentas ----------
  app.get("/api/providers", guard(), (_req, res) => { res.json(svc.listProviders()); });
  app.get("/api/accounts", guard(), wrap(async (req, res) => { res.json(await svc.listAccounts({ sync: req.query.sync !== "0" })); }));

  // ---------- puente con Postiz ----------
  app.get("/api/postiz/status", guard(), wrap(async (req, res) => {
    const st: any = await svc.postiz.status();
    if (req.query.check === "1") st.comprobacion = await svc.postiz.check();
    res.json(st);
  }));
  app.post("/api/postiz/sync", guard(), wrap(async (_req, res) => { res.json(await svc.postiz.sync()); }));
  app.post("/api/postiz/connect", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => {
    res.json(await svc.postiz.connectLink(String(req.body?.network || "")));
  }));
  // Vuelta desde Postiz después de conectar una red: sincroniza y regresa al panel.
  app.get("/postiz/retorno", wrap(async (_req, res) => {
    let msg: string, ok = true;
    try {
      const r = await svc.postiz.sync();
      msg = r.agregadas ? "Red conectada desde Postiz. Cuentas nuevas: " + r.agregadas : "Sincronizado con Postiz. Si la red no aparece, pulsa «Sincronizar desde Postiz» en un momento.";
    } catch (e: any) { ok = false; msg = "Volviste de Postiz, pero no se pudo sincronizar: " + e.message; }
    res.redirect("/app#cuentas?" + (ok ? "ok=" : "error=") + encodeURIComponent(msg));
  }));
  app.post("/api/accounts", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => {
    res.json(await svc.connectWithToken(String(req.body?.provider || ""), req.body?.values || {}));
  }));
  app.patch("/api/accounts/:id", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => {
    res.json(await svc.updateAccountSettings(String(req.params.id), req.body?.settings || {}));
  }));
  app.delete("/api/accounts/:id", guard({ sessionOnly: true }), wrap(async (req, res) => { await svc.deleteAccount(String(req.params.id)); res.json({ ok: true }); }));

  // ---------- OAuth ----------
  const redirectUri = (provider: string) => svc.cfg.baseUrl + "/oauth/callback/" + provider;
  app.get("/oauth/start/:provider", wrap(async (req, res) => {
    if (!(await sessionOk(req))) { res.redirect("/app"); return; }
    const p = svc.provider(String(req.params.provider));
    if (!p.authUrl) throw new UserError(p.name + " no usa inicio de sesión externo");
    const state = newId("st_");
    await svc.db.query("insert into oauth_states (state, provider) values ($1,$2)", [state, p.id]);
    try {
      res.redirect(p.authUrl({ redirectUri: redirectUri(p.id), state, env: svc.cfg.env }));
    } catch (e: any) {
      res.redirect("/app#cuentas?error=" + encodeURIComponent(e.message));
    }
  }));
  app.get("/oauth/callback/:provider", wrap(async (req, res) => {
    const back = (msg: string, ok = false) => res.redirect("/app#cuentas?" + (ok ? "ok=" : "error=") + encodeURIComponent(msg));
    if (!(await sessionOk(req))) { back("Inicia sesión en el panel y vuelve a intentar"); return; }
    const p = svc.provider(String(req.params.provider));
    const state = String(req.query.state || "");
    const st = await svc.db.query("delete from oauth_states where state=$1 and provider=$2 and created_at > now() - interval '20 minutes' returning state", [state, p.id]);
    if (!st.length) { back("La solicitud de conexión venció o no es válida. Inténtalo de nuevo."); return; }
    if (req.query.error) { back(p.name + ": " + String(req.query.error_description || req.query.error)); return; }
    if (p.id === "facebook") {
      // Facebook: no se guardan todas las páginas; se muestra una pantalla para elegir cuáles agregar.
      try {
        const env = svc.cfg.env;
        const e = requireEnv(env, ["META_APP_ID", "META_APP_SECRET"]);
        const g = "https://graph.facebook.com/" + (env.META_GRAPH_VERSION || "v23.0");
        const qq = (o: Record<string, string>) => new URLSearchParams(o).toString();
        const short = await graphApi("Facebook token", g + "/oauth/access_token?" + qq({ client_id: e.META_APP_ID, client_secret: e.META_APP_SECRET, redirect_uri: redirectUri(p.id), code: String(req.query.code || "") }));
        const long = await graphApi("Facebook token largo", g + "/oauth/access_token?" + qq({ grant_type: "fb_exchange_token", client_id: e.META_APP_ID, client_secret: e.META_APP_SECRET, fb_exchange_token: short.access_token }));
        const me = await graphApi("Facebook usuario", g + "/me?" + qq({ fields: "id", access_token: long.access_token }));
        const { pages, notes } = await listAllFacebookPages(g, long.access_token);
        if (!pages.length) { back("No encontré páginas de Facebook administradas por esta cuenta. Revisa que hayas dado acceso a tus páginas en el diálogo de Facebook."); return; }
        const selId = newId("sel_");
        await svc.db.query("delete from meta_page_selections where created_at < now() - interval '1 hour'");
        await svc.db.query("insert into meta_page_selections (id, data) values ($1,$2)", [selId, encrypt(svc.cfg.encryptionKey, JSON.stringify({ fbUserId: String(me.id), pages, notes }))]);
        res.redirect("/app#elegir-paginas?sel=" + encodeURIComponent(selId));
      } catch (e: any) {
        back("No se pudo conectar Facebook: " + e.message);
      }
      return;
    }
    try {
      const accs = await p.callback!(String(req.query.code || ""), { redirectUri: redirectUri(p.id), state, env: svc.cfg.env });
      const saved = await svc.saveAccounts(p.id, accs);
      back(p.name + ": conectadas " + saved.map((a) => a.name).join(", "), true);
    } catch (e: any) {
      back("No se pudo conectar " + p.name + ": " + e.message);
    }
  }));

  // ---------- Facebook: elegir páginas e Instagram vinculados ----------
  async function loadSelection(id: string) {
    const r = await svc.db.query("select data from meta_page_selections where id=$1 and created_at > now() - interval '1 hour'", [id]);
    if (!r.length) throw new UserError("La selección de páginas venció o no existe. Vuelve a conectar Facebook.", 404);
    return JSON.parse(decrypt(svc.cfg.encryptionKey, r[0].data));
  }
  app.get("/api/meta/pages/:sel", guard({ sessionOnly: true }), wrap(async (req, res) => {
    const d = await loadSelection(String(req.params.sel));
    const existing = await svc.listAccounts({ sync: false });
    res.json({
      notes: d.notes || [],
      pages: d.pages.map((p: any) => ({
        id: p.id, name: p.name, username: p.username || null, picture: p.picture || null, business: p.business || null,
        sin_token: !p.accessToken,
        ya_conectada: existing.some((a: any) => a.provider === "facebook" && (a.handle === p.id || (p.username && a.handle === "@" + p.username))),
        instagram: p.instagram ? { id: p.instagram.id, username: p.instagram.username || null, picture: p.instagram.picture || null,
          ya_conectada: existing.some((a: any) => a.provider === "instagram" && p.instagram.username && a.handle === "@" + p.instagram.username) } : null,
      })),
    });
  }));
  app.post("/api/meta/pages/:sel", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => {
    const selId = String(req.params.sel);
    const d = await loadSelection(selId);
    const fbIds: string[] = Array.isArray(req.body?.facebook) ? req.body.facebook.map(String) : [];
    const igIds: string[] = Array.isArray(req.body?.instagram) ? req.body.instagram.map(String) : [];
    if (!fbIds.length && !igIds.length) throw new UserError("Elige al menos una página o cuenta de Instagram.");
    const fb: any[] = [], ig: any[] = [];
    const sinToken: string[] = [];
    for (const p of d.pages) {
      const wantsFb = fbIds.includes(p.id);
      const wantsIg = p.instagram && igIds.includes(p.instagram.id);
      if (!wantsFb && !wantsIg) continue;
      if (!p.accessToken) { sinToken.push(p.name); continue; }
      if (wantsFb) fb.push({ name: p.name, handle: p.username ? "@" + p.username : p.id, credentials: { pageId: p.id, pageToken: p.accessToken, fbUserId: d.fbUserId }, settings: p.picture ? { picture: p.picture } : {} });
      if (wantsIg) ig.push({ name: p.instagram.username || ("Instagram " + p.instagram.id), handle: p.instagram.username ? "@" + p.instagram.username : "ig:" + p.instagram.id, credentials: { igUserId: p.instagram.id, pageToken: p.accessToken, pageId: p.id, fbUserId: d.fbUserId, via: "facebook" } });
    }
    const savedFb = await svc.saveAccounts("facebook", fb);
    const savedIg = await svc.saveAccounts("instagram", ig);
    await svc.db.query("delete from meta_page_selections where id=$1", [selId]);
    res.json({ facebook: savedFb.map((a) => a.name), instagram: savedIg.map((a) => a.name), sin_token: sinToken });
  }));

  // ---------- medios ----------
  app.get("/m/:id/:name", wrap(async (req, res) => {
    const m = await svc.getMedia(String(req.params.id));
    if (!m) { res.status(404).send("No encontrado"); return; }
    res.setHeader("content-type", m.mime);
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.setHeader("content-length", String(m.data.length));
    res.end(m.data);
  }));
  app.get("/api/media", guard(), wrap(async (_req, res) => { res.json(await svc.listMedia()); }));
  app.delete("/api/media/:id", guard(), wrap(async (req, res) => { await svc.deleteMedia(String(req.params.id)); res.json({ ok: true }); }));
  app.post("/api/media", guard(), express.json({ limit: "80mb" }), express.raw({ type: ["image/*", "video/*", "application/octet-stream"], limit: svc.maxUploadBytes }), wrap(async (req, res) => {
    if (Buffer.isBuffer(req.body)) {
      const filename = String(req.query.filename || req.headers["x-filename"] || "archivo");
      res.json(await svc.saveMedia(req.body, String(req.headers["content-type"] || "").split(";")[0], decodeURIComponent(filename)));
      return;
    }
    const b = req.body || {};
    if (b.url) { res.json(await svc.importMediaFromUrl(String(b.url))); return; }
    if (b.base64) { res.json(await svc.saveMedia(Buffer.from(String(b.base64).replace(/^data:[^,]+,/, ""), "base64"), String(b.mime || b.mime_type || "image/jpeg"), String(b.filename || "archivo"))); return; }
    throw new UserError("Envía el archivo (cuerpo binario con su tipo), o JSON con url o base64");
  }));

  // ---------- publicaciones ----------
  app.get("/api/posts", guard(), wrap(async (req, res) => {
    res.json(await svc.listPosts({ status: req.query.status ? String(req.query.status) : undefined, limit: Number(req.query.limit) || 50 }));
  }));
  app.get("/api/posts/:id", guard(), wrap(async (req, res) => { res.json(await svc.getPost(String(req.params.id))); }));
  app.post("/api/posts", guard(), express.json({ limit: "2mb" }), wrap(async (req, res) => {
    const b = req.body || {};
    const media = [
      ...((b.media || []) as any[]),
      ...((b.mediaIds || b.media_ids || []) as string[]).map((id) => ({ mediaId: id })),
      ...((b.mediaUrls || b.media_urls || []) as string[]).map((url) => ({ url })),
    ];
    const post = await svc.createPost({
      text: b.text, accountIds: b.accountIds || b.account_ids || [], media,
      scheduledAt: b.scheduledAt ?? b.scheduled_at ?? null, options: b.options, source: res.locals.auth === "apikey" ? "api" : "ui",
    });
    if (new Date(post.scheduled_at).getTime() <= Date.now() + 1000) {
      await publishSoon(scheduler);
      res.status(201).json(await svc.getPost(post.id));
      return;
    }
    res.status(201).json(post);
  }));
  app.patch("/api/posts/:id", guard(), express.json({ limit: "2mb" }), wrap(async (req, res) => {
    const b = req.body || {};
    const input: any = {};
    if (b.text !== undefined) input.text = b.text;
    if (b.media !== undefined || b.mediaIds || b.media_ids || b.mediaUrls || b.media_urls) {
      input.media = [
        ...((b.media || []) as any[]),
        ...((b.mediaIds || b.media_ids || []) as string[]).map((id) => ({ mediaId: id })),
        ...((b.mediaUrls || b.media_urls || []) as string[]).map((url) => ({ url })),
      ];
    }
    if (b.scheduledAt !== undefined || b.scheduled_at !== undefined) input.scheduledAt = b.scheduledAt ?? b.scheduled_at;
    if (b.accountIds || b.account_ids) input.accountIds = b.accountIds || b.account_ids;
    if (b.options) input.options = b.options;
    const post = await svc.updatePost(String(req.params.id), input);
    if (new Date(post.scheduled_at).getTime() <= Date.now() + 1000) {
      await publishSoon(scheduler);
      res.json(await svc.getPost(post.id));
      return;
    }
    res.json(post);
  }));
  app.post("/api/posts/:id/cancel", guard(), wrap(async (req, res) => { res.json(await svc.cancelPost(String(req.params.id))); }));
  app.post("/api/posts/:id/retry", guard(), wrap(async (req, res) => {
    const id = String(req.params.id);
    await svc.retryPost(id);
    await publishSoon(scheduler);
    res.json(await svc.getPost(id));
  }));
  app.delete("/api/posts/:id", guard(), wrap(async (req, res) => { await svc.deletePost(String(req.params.id)); res.json({ ok: true }); }));

  // ---------- programador externo (despierta el servicio y publica lo pendiente) ----------
  app.all("/api/cron/tick", wrap(async (req, res) => {
    const secret = svc.cfg.cronSecret;
    const given = String(req.headers["x-cron-secret"] || req.query.secret || "");
    const allowed = (secret && given && safeEqual(given, secret)) || (await svc.verifyApiKey(apiKeyFrom(req)));
    if (!allowed) { res.status(401).json({ error: "No autorizado" }); return; }
    res.json(await scheduler.tick());
  }));

  // ---------- MCP (HTTP streamable, sin sesión) ----------
  app.post("/mcp", express.json({ limit: "40mb" }), wrap(async (req, res) => {
    if (!(await svc.verifyApiKey(apiKeyFrom(req)))) {
      res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Falta una clave API válida (Authorization: Bearer pk_...)" }, id: null });
      return;
    }
    const server = createMcpServer(svc, scheduler);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }));
  app.all("/mcp", (_req, res) => { res.status(405).set("allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Usa POST" }, id: null }); });

  // ---------- TikTok: datos del creador para la pantalla de publicación ----------
  app.get("/api/accounts/:id/tiktok-creator", guard(), wrap(async (req, res) => {
    const acc = await svc.accountSecrets(String(req.params.id));
    if (!acc || acc.row.provider !== "tiktok") throw new UserError("Cuenta de TikTok no encontrada", 404);
    const { info, fresh } = await tiktokCreatorInfo(acc.credentials, svc.cfg.env);
    if (fresh) await svc.updateAccountCredentials(acc.row.id, fresh);
    res.json(info);
  }));

  // ---------- Meta: devolución de llamada de eliminación de datos ----------
  function parseSignedRequest(signed: string): any | null {
    const [sig, payload] = String(signed || "").split(".");
    if (!sig || !payload) return null;
    for (const key of ["META_APP_SECRET", "INSTAGRAM_APP_SECRET", "THREADS_APP_SECRET"]) {
      const secret = svc.cfg.env[key];
      if (!secret) continue;
      const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
      if (safeEqual(expected, sig.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"))) {
        try { return { ...JSON.parse(Buffer.from(payload, "base64url").toString()), _app: key }; } catch { return null; }
      }
    }
    return null;
  }
  const metaDeletion = wrap(async (req, res) => {
    const data = parseSignedRequest(String(req.body?.signed_request || ""));
    if (!data || !data.user_id) { res.status(400).json({ error: "signed_request no válido" }); return; }
    const r = await svc.deleteMetaUser(String(data.user_id), data._app);
    res.json({ url: svc.cfg.baseUrl + "/borrar-datos?codigo=" + r.code, confirmation_code: r.code });
  });
  app.post("/api/meta/data-deletion", express.urlencoded({ extended: false }), express.json(), metaDeletion);
  app.post("/api/meta/deauthorize", express.urlencoded({ extended: false }), express.json(), metaDeletion);

  // ---------- verificación de dominio de TikTok (archivo de firma) ----------
  app.use((req, res, next) => {
    const name = svc.cfg.env.TIKTOK_VERIFY_FILENAME;
    const content = svc.cfg.env.TIKTOK_VERIFY_CONTENT;
    if (!name || !content || req.method !== "GET") return next();
    const prefixes = ["", "/terminos", "/terms", "/privacidad", "/privacy", "/app", "/m"];
    if (prefixes.some((p) => req.path === p + "/" + name)) { res.type("text/plain").send(content); return; }
    next();
  });

  // ---------- páginas públicas ----------
  const html = (res: Response, body: string) => { res.type("html").setHeader("cache-control", "public, max-age=300"); res.send(body); };
  app.get("/", (_req, res) => html(res, homePage(svc.cfg)));
  app.get(["/privacidad", "/privacy"], (_req, res) => html(res, privacyPage(svc.cfg)));
  app.get(["/terminos", "/terms"], (_req, res) => html(res, termsPage(svc.cfg)));
  app.get(["/borrar-datos", "/data-deletion"], wrap(async (req, res) => {
    const code = req.query.codigo || req.query.code;
    const st = code ? await svc.deletionStatus(String(code)) : null;
    html(res, deletionPage(svc.cfg, st, code ? String(code) : undefined));
  }));

  // ---------- panel ----------
  app.get("/app", (_req, res) => { res.sendFile(path.join(PUBLIC_DIR, "app.html")); });
  app.use(express.static(PUBLIC_DIR, { index: false, maxAge: "5m" }));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof UserError) { res.status(err.status).json({ error: err.message, details: err.details }); return; }
    if (err?.type === "entity.too.large") { res.status(413).json({ error: "El archivo es demasiado grande" }); return; }
    console.error(err);
    res.status(500).json({ error: "Error interno: " + (err?.message || err) });
  });
  return app;
}
