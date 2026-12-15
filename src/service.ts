import type { Db } from "./db.ts";
import { migrate } from "./db.ts";
import type { Config } from "./config.ts";
import type { ProviderMap } from "./providers/index.ts";
import { isConfigured } from "./providers/index.ts";
import type { ConnectedAccount, MediaFile, MediaItem, Provider } from "./providers/types.ts";
import { ProviderError } from "./providers/types.ts";
import { graphemeLength } from "./providers/bluesky.ts";
import { decrypt, encrypt, generateApiKey, newId, sha256 } from "./security.ts";
import { parseScheduleTime, formatBogota } from "./time.ts";
import { PostizBridge, POSTIZ_PROVIDER, networkName } from "./postiz-bridge.ts";
import type { PostizClient } from "./postiz.ts";

export class UserError extends Error {
  status: number;
  details?: string[];
  constructor(message: string, status = 400, details?: string[]) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export interface MediaInput { url?: string; mediaId?: string; type?: "image" | "video" }

export interface CreatePostInput {
  text?: string;
  accountIds: string[];
  media?: (MediaInput | string)[];
  scheduledAt?: string | null;
  source?: string;
  options?: Record<string, any>;
}

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|avi|mkv)(\?|#|$)/i;

export function guessType(urlOrMime: string): "image" | "video" {
  if (/^video\//i.test(urlOrMime) || VIDEO_EXT.test(urlOrMime)) return "video";
  return "image";
}

export class Service {
  db: Db;
  cfg: Config;
  providers: ProviderMap;
  maxUploadBytes: number;
  postiz: PostizBridge;

  constructor(db: Db, cfg: Config, providers: ProviderMap) {
    this.db = db;
    this.cfg = cfg;
    this.providers = providers;
    this.maxUploadBytes = Number(cfg.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;
    this.postiz = new PostizBridge(this);
  }
  // Solo para pruebas: reemplaza el cliente de Postiz.
  setPostizClient(c: PostizClient | null) { this.postiz = new PostizBridge(this, c); }

  async init(): Promise<void> {
    await migrate(this.db);
    if (this.cfg.bootstrapApiKeyHash) {
      const rows = await this.db.query("select id from api_keys where hash=$1", [this.cfg.bootstrapApiKeyHash]);
      const any = await this.db.query("select count(*)::int as n from api_keys");
      if (!rows.length && any[0].n === 0) {
        await this.db.query("insert into api_keys (id,name,prefix,hash) values ($1,$2,$3,$4)", [newId("key_"), "Clave inicial", "pk_…", this.cfg.bootstrapApiKeyHash]);
      }
    }
  }

  // ---------- ajustes y administrador ----------
  async getSetting(key: string): Promise<string | undefined> {
    const r = await this.db.query("select value from settings where key=$1", [key]);
    return r[0]?.value;
  }
  async setSetting(key: string, value: string): Promise<void> {
    await this.db.query("insert into settings (key,value) values ($1,$2) on conflict (key) do update set value=excluded.value", [key, value]);
  }
  async adminPasswordHash(): Promise<string | undefined> {
    return (await this.getSetting("admin_password_hash")) || this.cfg.adminPasswordHash;
  }
  async sessionVersion(role = "admin"): Promise<string> {
    if (role === "reviewer") return sha256("revisor:" + (this.cfg.reviewerPasswordHash || "sin-clave")).slice(0, 12);
    return sha256((await this.adminPasswordHash()) || "sin-clave").slice(0, 12);
  }

  // ---------- claves API ----------
  async createApiKey(name: string) {
    const k = generateApiKey();
    const id = newId("key_");
    await this.db.query("insert into api_keys (id,name,prefix,hash) values ($1,$2,$3,$4)", [id, name || "Clave", k.prefix, k.hash]);
    return { id, name, prefix: k.prefix, key: k.key };
  }
  async listApiKeys() {
    return this.db.query("select id,name,prefix,created_at,last_used_at from api_keys where revoked_at is null order by created_at desc");
  }
  async revokeApiKey(id: string) {
    await this.db.query("update api_keys set revoked_at=now() where id=$1", [id]);
  }
  async verifyApiKey(key: string | undefined): Promise<boolean> {
    if (!key || !key.startsWith("pk_")) return false;
    const r = await this.db.query("update api_keys set last_used_at=now() where hash=$1 and revoked_at is null returning id", [sha256(key)]);
    return r.length > 0;
  }

  // ---------- redes ----------
  listProviders() {
    return [...this.providers.values()].map((p) => ({
      id: p.id, name: p.name, kind: p.kind, help: p.help, review: p.review || null,
      fields: p.fields || [], settingsFields: p.settingsFields || [], env: p.env || [],
      configured: isConfigured(p, this.cfg.env), limits: p.limits,
    }));
  }
  provider(id: string): Provider {
    const p = this.providers.get(id);
    if (!p) throw new UserError("Red desconocida: " + id);
    return p;
  }

  // ---------- cuentas ----------
  private publicAccount(r: any) {
    let settings: Record<string, string> = {};
    try { settings = JSON.parse(decrypt(this.cfg.encryptionKey, r.credentials)).settings || {}; } catch { /* nada */ }
    const p = this.providers.get(r.provider);
    const base: any = { id: r.id, provider: r.provider, providerName: p?.name || r.provider, name: r.name, handle: r.handle, settings, created_at: r.created_at };
    if (r.provider === POSTIZ_PROVIDER) {
      let c: any = {};
      try { c = JSON.parse(decrypt(this.cfg.encryptionKey, r.credentials)).credentials || {}; } catch { /* nada */ }
      base.via = "postiz";
      base.network = c.network;
      base.networkName = networkName(c.network || "");
      base.providerName = base.networkName + " (vía Postiz)";
      base.avatar = c.picture || null;
      base.handle = c.profile ? "@" + String(c.profile).replace(/^@/, "") : null;
      base.disabled = !!c.disabled;
    }
    return base;
  }
  async listAccounts(opts: { sync?: boolean } = {}) {
    if (opts.sync !== false) await this.postiz.syncIfStale();
    const rows = await this.db.query("select * from accounts order by created_at");
    return rows.map((r) => this.publicAccount(r));
  }
  async connectWithToken(providerId: string, values: Record<string, string>) {
    const p = this.provider(providerId);
    if (!p.connect) throw new UserError(p.name + " se conecta con el botón «Conectar» (inicio de sesión de la red)");
    try {
      const acc = await p.connect(values || {}, this.cfg.env);
      return (await this.saveAccounts(providerId, [acc]))[0];
    } catch (e: any) {
      if (e instanceof ProviderError) throw new UserError("No se pudo conectar " + p.name + ": " + e.message);
      throw e;
    }
  }
  async saveAccounts(providerId: string, accounts: ConnectedAccount[]) {
    const out: any[] = [];
    for (const a of accounts) {
      const blob = encrypt(this.cfg.encryptionKey, JSON.stringify({ credentials: a.credentials, settings: a.settings || {} }));
      const existing = a.handle ? await this.db.query("select id from accounts where provider=$1 and handle=$2", [providerId, a.handle]) : [];
      let id: string;
      if (existing.length) {
        id = existing[0].id;
        await this.db.query("update accounts set name=$2, credentials=$3 where id=$1", [id, a.name, blob]);
      } else {
        id = newId("acc_");
        await this.db.query("insert into accounts (id,provider,name,handle,credentials) values ($1,$2,$3,$4,$5)", [id, providerId, a.name, a.handle || null, blob]);
      }
      const r = await this.db.query("select * from accounts where id=$1", [id]);
      out.push(this.publicAccount(r[0]));
    }
    return out;
  }
  async accountSecrets(id: string): Promise<{ row: any; credentials: any; settings: Record<string, string> } | null> {
    const r = await this.db.query("select * from accounts where id=$1", [id]);
    if (!r.length) return null;
    const data = JSON.parse(decrypt(this.cfg.encryptionKey, r[0].credentials));
    return { row: r[0], credentials: data.credentials, settings: data.settings || {} };
  }
  async updateAccountCredentials(id: string, credentials: any) {
    const s = await this.accountSecrets(id);
    if (!s) return;
    await this.db.query("update accounts set credentials=$2 where id=$1", [id, encrypt(this.cfg.encryptionKey, JSON.stringify({ credentials, settings: s.settings }))]);
  }
  async updateAccountSettings(id: string, settings: Record<string, string>) {
    const s = await this.accountSecrets(id);
    if (!s) throw new UserError("Cuenta no encontrada", 404);
    const merged = { ...s.settings, ...settings };
    await this.db.query("update accounts set credentials=$2 where id=$1", [id, encrypt(this.cfg.encryptionKey, JSON.stringify({ credentials: s.credentials, settings: merged }))]);
    return this.publicAccount((await this.db.query("select * from accounts where id=$1", [id]))[0]);
  }
  // Solicitud de borrado de Meta: elimina las cuentas de ese usuario y devuelve un código de confirmación.
  async deleteMetaUser(userId: string, provider: string): Promise<{ code: string; deleted: number }> {
    const rows = await this.db.query("select id, provider, credentials from accounts where provider in ('facebook','instagram','threads')");
    let deleted = 0;
    for (const r of rows) {
      let c: any = {};
      try { c = JSON.parse(decrypt(this.cfg.encryptionKey, r.credentials)).credentials || {}; } catch { continue; }
      if ([c.fbUserId, c.igUserId, c.userId].map((x) => (x === undefined ? undefined : String(x))).includes(String(userId))) {
        await this.db.query("delete from accounts where id=$1", [r.id]);
        deleted++;
      }
    }
    const code = newId("del_");
    await this.db.query("insert into data_deletion_requests (code, provider, deleted) values ($1,$2,$3)", [code, provider, deleted]);
    return { code, deleted };
  }
  async deletionStatus(code: string) {
    const r = await this.db.query("select code, provider, deleted, created_at from data_deletion_requests where code=$1", [code]);
    return r[0] || null;
  }

  async deleteAccount(id: string) {
    await this.db.query("delete from accounts where id=$1", [id]);
  }

  // ---------- medios ----------
  mediaUrl(id: string, filename: string) {
    return this.cfg.baseUrl + "/m/" + id + "/" + encodeURIComponent(filename);
  }
  async saveMedia(data: Buffer, mime: string, filename: string) {
    if (!data.length) throw new UserError("El archivo está vacío");
    if (data.length > this.maxUploadBytes) throw new UserError("El archivo pesa más de " + Math.round(this.maxUploadBytes / 1048576) + " MB. Súbelo a otro lado y usa su URL.");
    if (!/^(image|video)\//.test(mime)) throw new UserError("Solo se aceptan imágenes o videos (tipo recibido: " + mime + ")");
    const id = newId("med_");
    const clean = (filename || "archivo").replace(/[^\w.\-]+/g, "_").slice(-80);
    await this.db.query("insert into media (id,filename,mime,size,data) values ($1,$2,$3,$4,$5)", [id, clean, mime, data.length, data]);
    return { id, filename: clean, mime, size: data.length, type: guessType(mime), url: this.mediaUrl(id, clean) };
  }
  async importMediaFromUrl(url: string) {
    const f = await this.downloadUrl(url);
    return this.saveMedia(f.data, f.mime, f.filename);
  }
  async getMedia(id: string): Promise<{ filename: string; mime: string; data: Buffer } | null> {
    const r = await this.db.query("select filename,mime,data from media where id=$1", [id]);
    if (!r.length) return null;
    return { filename: r[0].filename, mime: r[0].mime, data: Buffer.from(r[0].data) };
  }
  async listMedia() {
    const rows = await this.db.query("select id,filename,mime,size,created_at from media order by created_at desc limit 200");
    return rows.map((r) => ({ ...r, type: guessType(r.mime), url: this.mediaUrl(r.id, r.filename) }));
  }
  async deleteMedia(id: string) {
    await this.db.query("delete from media where id=$1", [id]);
  }
  async downloadUrl(url: string): Promise<MediaFile> {
    if (!/^https?:\/\//i.test(url)) throw new UserError("La URL debe empezar por http:// o https://");
    let res: Response;
    try { res = await fetch(url, { redirect: "follow" }); } catch (e: any) { throw new ProviderError("No se pudo descargar " + url + ": " + e.message, true); }
    if (!res.ok) throw new ProviderError("No se pudo descargar " + url + ": HTTP " + res.status, res.status >= 500);
    const data = Buffer.from(await res.arrayBuffer());
    const mime = (res.headers.get("content-type") || "").split(";")[0].trim() || (guessType(url) === "video" ? "video/mp4" : "image/jpeg");
    const filename = decodeURIComponent(new URL(url).pathname.split("/").pop() || "archivo") || "archivo";
    return { data, mime: mime === "application/octet-stream" ? (guessType(url) === "video" ? "video/mp4" : "image/jpeg") : mime, filename };
  }
  // Para publicar: si el medio es nuestro, se lee de la base; si no, se descarga.
  async fetchMedia(m: MediaItem): Promise<MediaFile> {
    const prefix = this.cfg.baseUrl + "/m/";
    if (m.url.startsWith(prefix)) {
      const id = m.url.slice(prefix.length).split("/")[0];
      const f = await this.getMedia(id);
      if (!f) throw new ProviderError("El archivo " + id + " ya no existe");
      return f;
    }
    return this.downloadUrl(m.url);
  }

  private async resolveMedia(items: (MediaInput | string)[]): Promise<MediaItem[]> {
    const out: MediaItem[] = [];
    for (const raw of items || []) {
      const it: MediaInput = typeof raw === "string" ? (raw.startsWith("med_") ? { mediaId: raw } : { url: raw }) : raw;
      if (it.mediaId) {
        const r = await this.db.query("select id,filename,mime from media where id=$1", [it.mediaId]);
        if (!r.length) throw new UserError("No existe el archivo " + it.mediaId);
        out.push({ url: this.mediaUrl(r[0].id, r[0].filename), type: guessType(r[0].mime), mime: r[0].mime, filename: r[0].filename });
      } else if (it.url) {
        if (!/^https?:\/\//i.test(it.url)) throw new UserError("URL de archivo no válida: " + it.url);
        out.push({ url: it.url, type: it.type || guessType(it.url) });
      }
    }
    return out;
  }

  // ---------- publicaciones ----------
  validate(text: string, media: MediaItem[], accounts: { name: string; provider: string; credentials?: string }[]): string[] {
    const errors: string[] = [];
    if (!text.trim() && !media.length) errors.push("Escribe un texto o agrega una imagen o video.");
    const videos = media.filter((m) => m.type === "video").length;
    const images = media.length - videos;
    for (const a of accounts) {
      if (a.provider === POSTIZ_PROVIDER) {
        let net = "";
        try { net = JSON.parse(decrypt(this.cfg.encryptionKey, a.credentials || "")).credentials?.network || ""; } catch { /* nada */ }
        errors.push(...this.postiz.validateNetwork(networkName(net) + " (" + a.name + ", vía Postiz)", net, text, media));
        continue;
      }
      const p = this.providers.get(a.provider);
      if (!p) { errors.push(a.name + ": red desconocida"); continue; }
      const L = p.limits;
      const label = p.name + " (" + a.name + ")";
      const len = p.id === "bluesky" ? graphemeLength(text) : [...text].length;
      if (L.maxChars && len > L.maxChars) errors.push(label + ": máximo " + L.maxChars + " caracteres (tienes " + len + ").");
      if (L.requiresMedia && !media.length) errors.push(label + ": necesita una imagen o un video.");
      if (L.requiresVideo && videos !== 1) errors.push(label + ": necesita exactamente un video.");
      if (L.requiresImage && !images) errors.push(label + ": necesita una imagen.");
      if (L.noVideo && videos) errors.push(label + ": no acepta videos.");
      if (L.maxMedia && media.length > L.maxMedia) errors.push(label + ": máximo " + L.maxMedia + " archivos.");
    }
    return errors;
  }

  async createPost(input: CreatePostInput) {
    const text = (input.text || "").replace(/\r\n/g, "\n");
    const ids = [...new Set(input.accountIds || [])];
    if (!ids.length) throw new UserError("Elige al menos una cuenta.");
    const accounts = await this.db.query("select id,provider,name,credentials from accounts where id = any($1::text[])", [ids]);
    const missing = ids.filter((id) => !accounts.find((a) => a.id === id));
    if (missing.length) throw new UserError("Cuentas no encontradas: " + missing.join(", "));
    const media = await this.resolveMedia(input.media || []);
    const errors = this.validate(text, media, accounts);
    const options = input.options && typeof input.options === "object" ? input.options : {};
    const tk = options.tiktok;
    if (tk && tk.brand_content && tk.privacy_level === "SELF_ONLY") errors.push("TikTok: el contenido de marca (branded content) no puede ser privado.");
    if (errors.length) throw new UserError("La publicación no cumple los requisitos", 400, errors);
    const now = new Date();
    let when: Date;
    try { when = parseScheduleTime(input.scheduledAt, now); } catch (e: any) { throw new UserError(e.message); }
    if (when.getTime() > now.getTime() + 366 * 86400000) throw new UserError("Solo se puede programar hasta un año adelante.");
    if (when.getTime() < now.getTime()) when = now;
    const postId = newId("post_");
    await this.db.query("insert into posts (id,text,media,scheduled_at,status,source,options) values ($1,$2,$3,$4,'scheduled',$5,$6)", [postId, text, JSON.stringify(media), when, input.source || "ui", JSON.stringify(options)]);
    for (const a of accounts) {
      await this.db.query("insert into post_targets (id,post_id,account_id,provider,account_name,status) values ($1,$2,$3,$4,$5,'pending')", [newId("tgt_"), postId, a.id, a.provider, a.name]);
    }
    // Las cuentas de Postiz se entregan a Postiz ya mismo (Postiz se encarga de publicar a la hora programada).
    if (accounts.some((a) => a.provider === POSTIZ_PROVIDER)) await this.postiz.dispatchPending(postId);
    return this.getPost(postId);
  }

  private shape(p: any, targets: any[]) {
    return {
      id: p.id, text: p.text, media: typeof p.media === "string" ? JSON.parse(p.media) : p.media,
      status: p.status, source: p.source,
      options: (typeof p.options === "string" ? JSON.parse(p.options) : p.options) || {},
      scheduled_at: new Date(p.scheduled_at).toISOString(), scheduled_at_bogota: formatBogota(p.scheduled_at),
      created_at: new Date(p.created_at).toISOString(),
      targets: targets.map((t) => ({
        id: t.id, account_id: t.account_id, provider: t.provider, account_name: t.account_name, status: t.status,
        attempts: t.attempts, next_attempt_at: t.next_attempt_at ? new Date(t.next_attempt_at).toISOString() : null,
        error: t.last_error, remote_id: t.remote_id, url: t.remote_url,
        published_at: t.published_at ? new Date(t.published_at).toISOString() : null,
        via: t.provider === POSTIZ_PROVIDER ? "postiz" : undefined,
      })),
    };
  }
  async getPost(id: string) {
    await this.postiz.refreshStatuses();
    const p = await this.db.query("select * from posts where id=$1", [id]);
    if (!p.length) throw new UserError("Publicación no encontrada", 404);
    const t = await this.db.query("select * from post_targets where post_id=$1 order by account_name", [id]);
    return this.shape(p[0], t);
  }
  async listPosts(opts: { status?: string; limit?: number } = {}) {
    await this.postiz.refreshStatuses();
    const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200);
    const statuses = opts.status ? String(opts.status).split(",") : null;
    const posts = statuses
      ? await this.db.query("select * from posts where status = any($1::text[]) order by scheduled_at desc limit $2", [statuses, limit])
      : await this.db.query("select * from posts order by scheduled_at desc limit $1", [limit]);
    if (!posts.length) return [];
    const targets = await this.db.query("select * from post_targets where post_id = any($1::text[]) order by account_name", [posts.map((p) => p.id)]);
    return posts.map((p) => this.shape(p, targets.filter((t) => t.post_id === p.id)));
  }
  async cancelPost(id: string) {
    const post = await this.getPost(id);
    const pending = post.targets.filter((t) => t.status === "pending" || ((t.status === "queued" || t.status === "publishing") && t.via === "postiz"));
    if (!pending.length) throw new UserError("Esta publicación ya no tiene envíos pendientes para cancelar (estado: " + post.status + ").", 409);
    const rows = await this.db.query("select * from post_targets where post_id=$1 and provider=$2 and status in ('queued','publishing') and remote_id is not null", [id, POSTIZ_PROVIDER]);
    const problems = await this.postiz.deleteRemote(rows);
    if (problems.length) throw new UserError("No se pudo cancelar en Postiz: " + problems.join("; "), 502);
    await this.db.query("update post_targets set status='cancelled' where post_id=$1 and (status='pending' or (provider=$2 and status in ('queued','publishing')))", [id, POSTIZ_PROVIDER]);
    await this.refreshPostStatus(id);
    return this.getPost(id);
  }
  async retryPost(id: string) {
    const r = await this.db.query("update post_targets set status='pending', attempts=0, next_attempt_at=now(), last_error=null where post_id=$1 and status='failed' returning id", [id]);
    if (!r.length) throw new UserError("No hay envíos fallidos para reintentar.", 409);
    await this.refreshPostStatus(id);
    return this.getPost(id);
  }
  async deletePost(id: string) {
    const r = await this.db.query("select count(*)::int as n from post_targets where post_id=$1 and status='publishing' and provider<>$2", [id, POSTIZ_PROVIDER]);
    if (r[0]?.n) throw new UserError("Se está publicando en este momento; intenta en un minuto.", 409);
    const remote = await this.db.query("select * from post_targets where post_id=$1 and provider=$2 and status in ('queued','publishing','draft') and remote_id is not null", [id, POSTIZ_PROVIDER]);
    const problems = await this.postiz.deleteRemote(remote);
    if (problems.length) throw new UserError("No se pudo borrar en Postiz: " + problems.join("; "), 502);
    await this.db.query("delete from posts where id=$1", [id]);
  }


  // Edita una publicación que todavía no se ha publicado (texto, medios, cuentas u hora).
  async updatePost(id: string, input: { text?: string; media?: (MediaInput | string)[]; scheduledAt?: string | null; accountIds?: string[]; options?: Record<string, any> }) {
    const post = await this.getPost(id);
    const rows = await this.db.query("select * from post_targets where post_id=$1", [id]);
    if (rows.some((t) => t.status === "published")) throw new UserError("Esta publicación ya se publicó en alguna cuenta; no se puede editar.", 409);
    if (rows.some((t) => t.status === "publishing" && t.provider !== POSTIZ_PROVIDER)) throw new UserError("Se está publicando en este momento; intenta en un minuto.", 409);
    if (!rows.some((t) => ["pending", "queued", "publishing", "failed", "draft"].includes(t.status))) throw new UserError("Esta publicación está cancelada; crea una nueva.", 409);
    const text = (input.text !== undefined ? input.text : post.text).replace(/\r\n/g, "\n");
    const media = input.media !== undefined ? await this.resolveMedia(input.media) : (post.media as MediaItem[]);
    const ids = input.accountIds ? [...new Set(input.accountIds)] : [...new Set(rows.map((t) => t.account_id))] as string[];
    if (!ids.length) throw new UserError("Elige al menos una cuenta.");
    const accounts = await this.db.query("select id,provider,name,credentials from accounts where id = any($1::text[])", [ids]);
    const missing = ids.filter((x) => !accounts.find((a) => a.id === x));
    if (missing.length) throw new UserError("Cuentas no encontradas: " + missing.join(", "));
    const errors = this.validate(text, media, accounts);
    const options = input.options && typeof input.options === "object" ? { ...post.options, ...input.options } : post.options;
    if (errors.length) throw new UserError("La publicación no cumple los requisitos", 400, errors);
    const now = new Date();
    let when: Date;
    if (input.scheduledAt === undefined) when = new Date(post.scheduled_at);
    else { try { when = parseScheduleTime(input.scheduledAt, now); } catch (e: any) { throw new UserError(e.message); } }
    if (when.getTime() > now.getTime() + 366 * 86400000) throw new UserError("Solo se puede programar hasta un año adelante.");
    if (when.getTime() < now.getTime()) when = now;
    // Lo que ya estaba en Postiz se borra allí y se vuelve a enviar con los datos nuevos.
    const remote = rows.filter((t) => t.provider === POSTIZ_PROVIDER && t.remote_id && ["queued", "publishing", "draft"].includes(t.status));
    const problems = await this.postiz.deleteRemote(remote);
    if (problems.length) throw new UserError("No se pudo actualizar en Postiz: " + problems.join("; "), 502);
    await this.db.query("update posts set text=$2, media=$3, scheduled_at=$4, options=$5, updated_at=now() where id=$1", [id, text, JSON.stringify(media), when, JSON.stringify(options || {})]);
    await this.db.query("delete from post_targets where post_id=$1", [id]);
    for (const a of accounts) {
      await this.db.query("insert into post_targets (id,post_id,account_id,provider,account_name,status) values ($1,$2,$3,$4,$5,'pending')", [newId("tgt_"), id, a.id, a.provider, a.name]);
    }
    if (accounts.some((a) => a.provider === POSTIZ_PROVIDER)) await this.postiz.dispatchPending(id);
    await this.refreshPostStatus(id);
    return this.getPost(id);
  }

  async refreshPostStatus(postId: string) {
    const t = await this.db.query("select status, attempts from post_targets where post_id=$1", [postId]);
    const count = (s: string) => t.filter((x) => x.status === s).length;
    const active = t.filter((x) => x.status !== "cancelled");
    let status: string;
    if (!active.length) status = "cancelled";
    else if (count("pending") || count("publishing") || count("queued")) status = count("queued") && !count("pending") && !count("publishing") ? "scheduled" : active.some((x) => x.attempts > 0 || x.status === "published" || x.status === "queued") ? "publishing" : "scheduled";
    else if (count("draft") && count("draft") === active.length) status = "draft";
    else if (count("published") === active.length) status = "published";
    else if (count("published")) status = "partial";
    else status = "failed";
    await this.db.query("update posts set status=$2, updated_at=now() where id=$1", [postId, status]);
    return status;
  }
}
