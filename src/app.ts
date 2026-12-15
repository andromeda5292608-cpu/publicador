import express from "express";
import type { Request, Response, NextFunction } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Service } from "./service.ts";
import { UserError } from "./service.ts";
import type { Scheduler } from "./scheduler.ts";
import { createMcpServer, publishSoon } from "./mcp.ts";
import { hashPassword, newId, safeEqual, signSession, verifyPassword, verifySession } from "./security.ts";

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

  async function sessionOk(req: Request) {
    return verifySession(svc.cfg.sessionSecret, cookies(req).sid, await svc.sessionVersion());
  }

  // Sesión del panel o clave API.
  const guard = (opts: { sessionOnly?: boolean } = {}) => (req: Request, res: Response, next: NextFunction) => {
    (async () => {
      if (await sessionOk(req)) {
        if (req.method !== "GET" && req.headers.origin && req.headers.origin !== baseOrigin) {
          res.status(403).json({ error: "Origen no permitido" });
          return;
        }
        res.locals.auth = "session";
        return next();
      }
      if (!opts.sessionOnly && (await svc.verifyApiKey(apiKeyFrom(req)))) {
        res.locals.auth = "apikey";
        return next();
      }
      res.status(401).json({ error: opts.sessionOnly ? "Inicia sesión en el panel" : "Falta una sesión o una clave API válida" });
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
    if (!verifyPassword(String(req.body?.password || ""), hash)) {
      const cur = f && f.until > Date.now() ? f : { n: 0, until: Date.now() + 15 * 60_000 };
      cur.n++;
      loginFails.set(ip, cur);
      res.status(401).json({ error: "Contraseña incorrecta" });
      return;
    }
    loginFails.delete(ip);
    const token = signSession(svc.cfg.sessionSecret, await svc.sessionVersion());
    res.setHeader("set-cookie", "sid=" + token + "; HttpOnly; Path=/; SameSite=Lax; Max-Age=1209600" + (secure ? "; Secure" : ""));
    res.json({ ok: true });
  }));
  app.post("/api/logout", (_req, res) => {
    res.setHeader("set-cookie", "sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0" + (secure ? "; Secure" : ""));
    res.json({ ok: true });
  });
  app.get("/api/me", wrap(async (req, res) => { res.json({ loggedIn: await sessionOk(req), baseUrl: svc.cfg.baseUrl }); }));
  app.post("/api/password", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => {
    const { current, next } = req.body || {};
    if (!verifyPassword(String(current || ""), await svc.adminPasswordHash())) throw new UserError("La contraseña actual no es correcta", 401);
    if (!next || String(next).length < 10) throw new UserError("La nueva contraseña debe tener al menos 10 caracteres");
    await svc.setSetting("admin_password_hash", hashPassword(String(next)));
    const token = signSession(svc.cfg.sessionSecret, await svc.sessionVersion());
    res.setHeader("set-cookie", "sid=" + token + "; HttpOnly; Path=/; SameSite=Lax; Max-Age=1209600" + (secure ? "; Secure" : ""));
    res.json({ ok: true });
  }));

  // ---------- claves API (solo panel) ----------
  app.get("/api/keys", guard({ sessionOnly: true }), wrap(async (_req, res) => { res.json(await svc.listApiKeys()); }));
  app.post("/api/keys", guard({ sessionOnly: true }), express.json(), wrap(async (req, res) => { res.json(await svc.createApiKey(String(req.body?.name || "Clave"))); }));
  app.delete("/api/keys/:id", guard({ sessionOnly: true }), wrap(async (req, res) => { await svc.revokeApiKey(String(req.params.id)); res.json({ ok: true }); }));

  // ---------- redes y cuentas ----------
  app.get("/api/providers", guard(), (_req, res) => { res.json(svc.listProviders()); });
  app.get("/api/accounts", guard(), wrap(async (_req, res) => { res.json(await svc.listAccounts()); }));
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
    if (!(await sessionOk(req))) { res.redirect("/"); return; }
    const p = svc.provider(String(req.params.provider));
    if (!p.authUrl) throw new UserError(p.name + " no usa inicio de sesión externo");
    const state = newId("st_");
    await svc.db.query("insert into oauth_states (state, provider) values ($1,$2)", [state, p.id]);
    try {
      res.redirect(p.authUrl({ redirectUri: redirectUri(p.id), state, env: svc.cfg.env }));
    } catch (e: any) {
      res.redirect("/#cuentas?error=" + encodeURIComponent(e.message));
    }
  }));
  app.get("/oauth/callback/:provider", wrap(async (req, res) => {
    const back = (msg: string, ok = false) => res.redirect("/#cuentas?" + (ok ? "ok=" : "error=") + encodeURIComponent(msg));
    if (!(await sessionOk(req))) { back("Inicia sesión en el panel y vuelve a intentar"); return; }
    const p = svc.provider(String(req.params.provider));
    const state = String(req.query.state || "");
    const st = await svc.db.query("delete from oauth_states where state=$1 and provider=$2 and created_at > now() - interval '20 minutes' returning state", [state, p.id]);
    if (!st.length) { back("La solicitud de conexión venció o no es válida. Inténtalo de nuevo."); return; }
    if (req.query.error) { back(p.name + ": " + String(req.query.error_description || req.query.error)); return; }
    try {
      const accs = await p.callback!(String(req.query.code || ""), { redirectUri: redirectUri(p.id), state, env: svc.cfg.env });
      const saved = await svc.saveAccounts(p.id, accs);
      back(p.name + ": conectadas " + saved.map((a) => a.name).join(", "), true);
    } catch (e: any) {
      back("No se pudo conectar " + p.name + ": " + e.message);
    }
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
      scheduledAt: b.scheduledAt ?? b.scheduled_at ?? null, source: res.locals.auth === "apikey" ? "api" : "ui",
    });
    if (new Date(post.scheduled_at).getTime() <= Date.now() + 1000) {
      await publishSoon(scheduler);
      res.status(201).json(await svc.getPost(post.id));
      return;
    }
    res.status(201).json(post);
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

  // ---------- panel ----------
  app.use(express.static(PUBLIC_DIR, { index: "index.html", maxAge: "5m" }));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof UserError) { res.status(err.status).json({ error: err.message, details: err.details }); return; }
    if (err?.type === "entity.too.large") { res.status(413).json({ error: "El archivo es demasiado grande" }); return; }
    console.error(err);
    res.status(500).json({ error: "Error interno: " + (err?.message || err) });
  });
  return app;
}
