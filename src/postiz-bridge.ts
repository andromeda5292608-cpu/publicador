// Puente con Postiz: importa los canales conectados en Postiz como cuentas del publicador
// y envía las publicaciones a Postiz (ahora, programadas o como borrador). Postiz publica en la red.
import type { Service } from "./service.ts";
import { UserError } from "./service.ts";
import type { MediaItem } from "./providers/types.ts";
import { PostizClient, PostizError, networkName, POSTIZ_CONNECTABLE } from "./postiz.ts";
export { networkName };
import { encrypt, decrypt, newId } from "./security.ts";

export const POSTIZ_PROVIDER = "postiz";
const STALE_MS = 10 * 60_000;
const STATUS_SYNC_MS = 60_000;

// Límites por red (los mismos que usa el publicador para sus conexiones directas).
export const NETWORK_LIMITS: Record<string, { maxChars?: number; requiresMedia?: boolean; requiresVideo?: boolean; requiresImage?: boolean; noVideo?: boolean; maxMedia?: number }> = {
  facebook: { maxChars: 63206, maxMedia: 10 },
  instagram: { maxChars: 2200, requiresMedia: true, maxMedia: 10 },
  "instagram-standalone": { maxChars: 2200, requiresMedia: true, maxMedia: 10 },
  threads: { maxChars: 500, maxMedia: 10 },
  tiktok: { requiresMedia: true, maxMedia: 35, maxChars: 2200 },
  youtube: { requiresVideo: true, maxMedia: 1, maxChars: 5000 },
  linkedin: { maxChars: 3000, maxMedia: 9 },
  "linkedin-page": { maxChars: 3000, maxMedia: 9 },
  pinterest: { requiresImage: true, noVideo: true, maxMedia: 1, maxChars: 500 },
  bluesky: { maxChars: 300, maxMedia: 4 },
  mastodon: { maxChars: 500, maxMedia: 4 },
  reddit: { maxChars: 40000, maxMedia: 1 },
  slack: { maxChars: 3000 },
  discord: { maxChars: 2000, maxMedia: 10 },
  telegram: { maxChars: 4096, maxMedia: 10 },
  devto: { noVideo: true, maxMedia: 1 },
};

export interface PostizAccountInfo { integrationId: string; network: string; picture?: string; profile?: string; disabled?: boolean }

export class PostizBridge {
  svc: Service;
  client: PostizClient | null;
  private lastStatusSync = 0;
  private syncing: Promise<any> | null = null;

  constructor(svc: Service, client?: PostizClient | null) {
    this.svc = svc;
    const key = svc.cfg.env.POSTIZ_API_KEY;
    this.client = client !== undefined ? client : key ? new PostizClient(key, { base: svc.cfg.env.POSTIZ_API_URL || undefined }) : null;
  }

  get configured() { return !!this.client; }

  private need(): PostizClient {
    if (!this.client) throw new UserError("Postiz no está configurado en el servidor (falta la clave de Postiz).", 503);
    return this.client;
  }

  private wrap(e: unknown): never {
    if (e instanceof UserError) throw e;
    if (e instanceof PostizError) throw new UserError(e.message, e.status === 429 ? 429 : 502);
    throw e;
  }

  async status() {
    const last = await this.svc.getSetting("postiz_last_sync");
    const rows = await this.svc.db.query("select count(*)::int as n from accounts where provider=$1", [POSTIZ_PROVIDER]);
    return {
      configurado: this.configured,
      ultima_sincronizacion: last || null,
      ultimo_error: (await this.svc.getSetting("postiz_last_error")) || null,
      cuentas: rows[0]?.n || 0,
      url_postiz: "https://platform.postiz.com",
    };
  }

  // Comprueba la clave sin cambiar nada (solo lectura).
  async check(): Promise<{ ok: boolean; error?: string }> {
    if (!this.client) return { ok: false, error: "Postiz no está configurado en el servidor." };
    try { await this.client.listIntegrations(); return { ok: true }; }
    catch (e: any) { return { ok: false, error: e.message }; }
  }

  async syncIfStale() {
    if (!this.client) return;
    const last = await this.svc.getSetting("postiz_last_sync_attempt");
    if (last && Date.now() - new Date(last).getTime() < STALE_MS) return;
    try { await this.sync(); } catch { /* el error queda guardado en postiz_last_error */ }
  }

  sync(): Promise<{ agregadas: number; actualizadas: number; quitadas: number; omitidas_x: number; cuentas: any[] }> {
    if (this.syncing) return this.syncing;
    this.syncing = this.doSync().finally(() => { this.syncing = null; });
    return this.syncing;
  }

  private async doSync() {
    const c = this.need();
    await this.svc.setSetting("postiz_last_sync_attempt", new Date().toISOString());
    let list;
    try { list = await c.listIntegrations(); }
    catch (e: any) { await this.svc.setSetting("postiz_last_error", String(e.message)); this.wrap(e); }
    const db = this.svc.db;
    const existing = await db.query("select * from accounts where provider=$1", [POSTIZ_PROVIDER]);
    const byHandle = new Map(existing.map((r) => [r.handle, r]));
    let agregadas = 0, actualizadas = 0, quitadas = 0, omitidas_x = 0;
    const seen = new Set<string>();
    for (const it of list) {
      if (!it?.id) continue;
      if (it.identifier === "x") { omitidas_x++; continue; } // regla del negocio: nunca publicar en X
      seen.add(it.id);
      const info: PostizAccountInfo = { integrationId: it.id, network: it.identifier, picture: it.picture || undefined, profile: it.profile || undefined, disabled: !!it.disabled };
      const blob = encrypt(this.svc.cfg.encryptionKey, JSON.stringify({ credentials: info, settings: {} }));
      const name = it.name || it.profile || networkName(it.identifier);
      const prev = byHandle.get(it.id);
      if (prev) {
        // conserva los ajustes de la cuenta (p. ej. tablero de Pinterest)
        let settings = {};
        try { settings = JSON.parse(decrypt(this.svc.cfg.encryptionKey, prev.credentials)).settings || {}; } catch { /* nada */ }
        await db.query("update accounts set name=$2, credentials=$3 where id=$1", [prev.id, name, encrypt(this.svc.cfg.encryptionKey, JSON.stringify({ credentials: info, settings }))]);
        actualizadas++;
      } else {
        await db.query("insert into accounts (id,provider,name,handle,credentials) values ($1,$2,$3,$4,$5)", [newId("acc_"), POSTIZ_PROVIDER, name, it.id, blob]);
        agregadas++;
      }
    }
    for (const r of existing) {
      if (seen.has(r.handle)) continue;
      const active = await db.query("select count(*)::int as n from post_targets where account_id=$1 and status in ('pending','queued','publishing')", [r.id]);
      if (active[0].n) {
        // tiene envíos en curso: se marca como desconectada en vez de borrarla
        try {
          const d = JSON.parse(decrypt(this.svc.cfg.encryptionKey, r.credentials));
          d.credentials.disabled = true; d.credentials.removed = true;
          await db.query("update accounts set credentials=$2 where id=$1", [r.id, encrypt(this.svc.cfg.encryptionKey, d)]);
        } catch { /* nada */ }
      } else {
        await db.query("delete from accounts where id=$1", [r.id]);
        quitadas++;
      }
    }
    await this.svc.setSetting("postiz_last_sync", new Date().toISOString());
    await this.svc.setSetting("postiz_last_error", "");
    const cuentas = (await this.svc.listAccounts()).filter((a: any) => a.via === "postiz");
    return { agregadas, actualizadas, quitadas, omitidas_x, cuentas };
  }

  async connectLink(network: string): Promise<{ url: string }> {
    const c = this.need();
    if (network === "x") throw new UserError("X no está disponible en el publicador.");
    if (!POSTIZ_CONNECTABLE.includes(network)) throw new UserError("Esa red no se puede conectar con un enlace de Postiz: " + network);
    const redirect = this.svc.cfg.baseUrl + "/postiz/retorno?red=" + encodeURIComponent(network);
    try { return { url: await c.connectLink(network, redirect) }; }
    catch (e) { this.wrap(e); }
  }

  // ---------- ajustes por red ----------
  buildSettings(network: string, text: string, media: MediaItem[], options: Record<string, any>, accountSettings: Record<string, string>): Record<string, any> {
    const o = options || {};
    const po = o.postiz && typeof o.postiz === "object" ? o.postiz : {};
    const per = po[network] && typeof po[network] === "object" ? po[network] : {};
    const firstLine = (text.split("\n").find((l) => l.trim()) || "").trim();
    const s: Record<string, any> = { __type: network };
    switch (network) {
      case "instagram":
      case "instagram-standalone":
        Object.assign(s, { post_type: "post" }, per);
        break;
      case "youtube": {
        const y = { ...(o.youtube || {}), ...per };
        let title = String(y.title || firstLine || "Video").slice(0, 100);
        if (title.length < 2) title = "Video";
        Object.assign(s, { title, type: y.type || y.privacy || "public", selfDeclaredMadeForKids: y.selfDeclaredMadeForKids || "no" });
        if (y.tags) s.tags = y.tags;
        break;
      }
      case "tiktok": {
        const t = { ...(o.tiktok || {}), ...per };
        Object.assign(s, {
          privacy_level: t.privacy_level || "PUBLIC_TO_EVERYONE",
          duet: t.duet ?? t.allow_duet ?? false,
          stitch: t.stitch ?? t.allow_stitch ?? false,
          comment: t.comment ?? t.allow_comment ?? true,
          autoAddMusic: t.autoAddMusic || "no",
          brand_content_toggle: !!(t.brand_content_toggle ?? t.brand_content),
          brand_organic_toggle: !!(t.brand_organic_toggle ?? t.brand_organic),
          content_posting_method: t.content_posting_method || "DIRECT_POST",
        });
        if (t.title) s.title = String(t.title).slice(0, 90);
        break;
      }
      case "pinterest": {
        const p = { ...(o.pinterest || {}), ...per };
        const board = p.board || accountSettings.board;
        if (!board) throw new UserError("Pinterest (vía Postiz): falta el tablero. Indica options.postiz.pinterest.board o guarda el tablero en los ajustes de la cuenta.");
        Object.assign(s, { board: String(board) });
        if (p.title || firstLine) s.title = String(p.title || firstLine).slice(0, 100);
        if (p.link) s.link = p.link;
        break;
      }
      case "reddit": {
        const r = { ...(o.reddit || {}), ...per };
        const sub = r.subreddit || accountSettings.subreddit;
        if (!sub) throw new UserError("Reddit (vía Postiz): falta el subreddit. Indícalo en options.postiz.reddit.subreddit.");
        const type = r.type || (media.some((m) => m.type === "video") ? "video" : media.length ? "image" : "self");
        s.subreddit = [{ value: { subreddit: String(sub).replace(/^\/?r\//, ""), title: String(r.title || firstLine || "Publicación").slice(0, 300), type, is_flair_required: false, ...(r.url ? { url: r.url } : {}) } }];
        break;
      }
      case "discord":
      case "slack": {
        const ch = per.channel || (o[network] || {}).channel || accountSettings.channel;
        if (!ch) throw new UserError(networkName(network) + " (vía Postiz): falta el canal. Indícalo en options.postiz." + network + ".channel o en los ajustes de la cuenta.");
        s.channel = String(ch);
        break;
      }
      default:
        Object.assign(s, per);
    }
    if (per.__type) s.__type = per.__type;
    s.__type = network;
    return s;
  }

  validateNetwork(label: string, network: string, text: string, media: MediaItem[]): string[] {
    const L = NETWORK_LIMITS[network];
    if (!L) return [];
    const errors: string[] = [];
    const videos = media.filter((m) => m.type === "video").length;
    const images = media.length - videos;
    const len = [...text].length;
    if (L.maxChars && len > L.maxChars) errors.push(label + ": máximo " + L.maxChars + " caracteres (tienes " + len + ").");
    if (L.requiresMedia && !media.length) errors.push(label + ": necesita una imagen o un video.");
    if (L.requiresVideo && videos !== 1) errors.push(label + ": necesita exactamente un video.");
    if (L.requiresImage && !images) errors.push(label + ": necesita una imagen.");
    if (L.noVideo && videos) errors.push(label + ": no acepta videos.");
    if (L.maxMedia && media.length > L.maxMedia) errors.push(label + ": máximo " + L.maxMedia + " archivos.");
    return errors;
  }

  // Envía un destino a Postiz. Devuelve el id de la publicación en Postiz.
  async submitTarget(t: any, post: any, mode: "now" | "schedule" | "draft"): Promise<{ id: string }> {
    const c = this.need();
    const acc = await this.svc.accountSecrets(t.account_id);
    if (!acc) throw new UserError("La cuenta ya no está conectada");
    const info = acc.credentials as PostizAccountInfo;
    if (info.disabled) throw new UserError("El canal " + t.account_name + " está desactivado o desconectado en Postiz.");
    const media: MediaItem[] = typeof post.media === "string" ? JSON.parse(post.media) : post.media;
    const options = (typeof post.options === "string" ? JSON.parse(post.options) : post.options) || {};
    const settings = this.buildSettings(info.network, post.text, media, options, acc.settings);
    const images: { id: string; path: string }[] = [];
    for (const m of media) {
      const cacheKey = "postiz_media:" + m.url;
      const cached = await this.svc.getSetting(cacheKey);
      if (cached) { images.push(JSON.parse(cached)); continue; }
      const f = await this.svc.fetchMedia(m);
      const up = await c.upload(f.data, f.mime, f.filename);
      await this.svc.setSetting(cacheKey, JSON.stringify(up));
      images.push(up);
    }
    const when = new Date(post.scheduled_at);
    const payload = {
      type: mode,
      date: (mode === "schedule" ? when : new Date()).toISOString(),
      shortLink: false,
      tags: [],
      posts: [{ integration: { id: info.integrationId }, value: [{ content: post.text || "", image: images }], settings }],
    };
    const res = await c.createPost(payload);
    const mine = res.find((r) => r.integration === info.integrationId) || res[0];
    if (!mine?.postId) throw new PostizError("Postiz no devolvió el id de la publicación.");
    return { id: mine.postId };
  }

  // Envía a Postiz los destinos pendientes de cuentas Postiz.
  async dispatchPending(postId?: string) {
    const db = this.svc.db;
    const rows = postId
      ? await db.query("select * from post_targets where provider=$1 and status='pending' and post_id=$2", [POSTIZ_PROVIDER, postId])
      : await db.query("select * from post_targets where provider=$1 and status='pending'", [POSTIZ_PROVIDER]);
    const touched = new Set<string>();
    for (const t of rows) {
      const claimed = await db.query("update post_targets set status='publishing', claimed_at=now(), attempts=attempts+1 where id=$1 and status='pending' returning *", [t.id]);
      if (!claimed.length) continue;
      touched.add(t.post_id);
      const post = (await db.query("select * from posts where id=$1", [t.post_id]))[0];
      const future = new Date(post.scheduled_at).getTime() > Date.now() + 60_000;
      try {
        const r = await this.submitTarget(t, post, future ? "schedule" : "now");
        await db.query("update post_targets set status=$2, remote_id=$3, last_error=null, next_attempt_at=null where id=$1", [t.id, future ? "queued" : "publishing", r.id]);
      } catch (e: any) {
        const retryable = e instanceof PostizError ? e.retryable : false;
        const msg = String(e?.message || e).slice(0, 1000);
        if (retryable && claimed[0].attempts < this.svc.cfg.maxAttempts) {
          await db.query("update post_targets set status='pending', last_error=$2, next_attempt_at=$3 where id=$1", [t.id, msg + " (se reintentará)", new Date(Date.now() + 5 * 60_000)]);
        } else {
          await db.query("update post_targets set status='failed', last_error=$2, next_attempt_at=null where id=$1", [t.id, msg]);
        }
      }
    }
    for (const id of touched) await this.svc.refreshPostStatus(id);
  }

  // Consulta en Postiz el estado de los envíos entregados a Postiz.
  async refreshStatuses(force = false) {
    if (!this.client) return;
    if (!force && Date.now() - this.lastStatusSync < STATUS_SYNC_MS) return;
    const db = this.svc.db;
    const rows = await db.query("select t.*, p.scheduled_at from post_targets t join posts p on p.id=t.post_id where t.provider=$1 and t.status in ('queued','publishing') and t.remote_id is not null", [POSTIZ_PROVIDER]);
    if (!rows.length) return;
    this.lastStatusSync = Date.now();
    const times = rows.map((r) => new Date(r.scheduled_at).getTime());
    const start = new Date(Math.min(...times) - 2 * 86400_000);
    const end = new Date(Math.max(...times, Date.now()) + 2 * 86400_000);
    let list;
    try { list = await this.client.listPosts(start, end); } catch { return; }
    const byId = new Map(list.map((p) => [p.id, p]));
    const touched = new Set<string>();
    for (const r of rows) {
      const p = byId.get(r.remote_id);
      if (!p) {
        // Ya no aparece en Postiz: si era una programada, alguien la borró en Postiz.
        if (r.status === "queued") {
          await db.query("update post_targets set status='cancelled', last_error='La publicación ya no existe en Postiz (se borró desde Postiz).' where id=$1", [r.id]);
          touched.add(r.post_id);
        } else if (Date.now() - new Date(r.scheduled_at).getTime() > 2 * 86400_000) {
          await db.query("update post_targets set status='published', published_at=coalesce(published_at, now()) where id=$1", [r.id]);
          touched.add(r.post_id);
        }
        continue;
      }
      if (p.state === "PUBLISHED") {
        await db.query("update post_targets set status='published', published_at=coalesce(published_at, now()), remote_url=$2, last_error=null where id=$1", [r.id, p.releaseURL || null]);
        touched.add(r.post_id);
      } else if (p.state === "ERROR") {
        await db.query("update post_targets set status='failed', last_error=$2 where id=$1", [r.id, "Postiz no pudo publicar: " + (p.error || "la red rechazó la publicación")]);
        touched.add(r.post_id);
      } else if (p.state === "DRAFT") {
        await db.query("update post_targets set status='draft' where id=$1", [r.id]);
        touched.add(r.post_id);
      } else if (p.releaseURL && !r.remote_url) {
        await db.query("update post_targets set remote_url=$2 where id=$1", [r.id, p.releaseURL]);
      }
    }
    for (const id of touched) await this.svc.refreshPostStatus(id);
  }

  // Borra en Postiz los envíos entregados. Devuelve los que no se pudieron borrar.
  async deleteRemote(targets: any[]): Promise<string[]> {
    const problems: string[] = [];
    for (const t of targets) {
      if (t.provider !== POSTIZ_PROVIDER || !t.remote_id) continue;
      if (!this.client) { problems.push(t.account_name + ": Postiz no está configurado"); continue; }
      try { await this.client.deletePost(t.remote_id); }
      catch (e: any) { problems.push(t.account_name + ": " + e.message); }
    }
    return problems;
  }
}
