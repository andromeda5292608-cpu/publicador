// Cliente de la API pública de Postiz (https://docs.postiz.com/public-api).
// Base: https://api.postiz.com/public/v1 · encabezado Authorization: <clave>
import { ProviderError } from "./providers/types.ts";

export const POSTIZ_BASE = "https://api.postiz.com/public/v1";

export const NETWORK_NAMES: Record<string, string> = {
  linkedin: "LinkedIn", "linkedin-page": "LinkedIn (página)", facebook: "Facebook", instagram: "Instagram",
  "instagram-standalone": "Instagram", threads: "Threads", bluesky: "Bluesky", mastodon: "Mastodon", warpcast: "Warpcast",
  nostr: "Nostr", vk: "VK", youtube: "YouTube", tiktok: "TikTok", reddit: "Reddit", lemmy: "Lemmy", discord: "Discord",
  slack: "Slack", telegram: "Telegram", kick: "Kick", twitch: "Twitch", pinterest: "Pinterest", dribbble: "Dribbble",
  medium: "Medium", devto: "DEV.to", hashnode: "Hashnode", wordpress: "WordPress", gmb: "Google Mi Negocio",
  listmonk: "Listmonk", moltbook: "Moltbook", skool: "Skool", whop: "Whop", tumblr: "Tumblr", mewe: "MeWe", x: "X",
};
export function networkName(id: string): string { return NETWORK_NAMES[id] || id; }

// Redes que se pueden conectar con un enlace de Postiz (inicio de sesión en la red).
export const POSTIZ_CONNECTABLE = ["facebook", "instagram", "threads", "tiktok", "youtube", "linkedin", "linkedin-page", "pinterest", "reddit", "bluesky", "discord", "slack", "telegram", "wordpress", "gmb", "twitch", "kick", "dribbble", "medium", "devto", "hashnode"];

export interface PostizIntegration { id: string; name: string; identifier: string; picture?: string; disabled?: boolean; profile?: string }
export interface PostizMedia { id: string; path: string }
export interface PostizPost { id: string; publishDate?: string; releaseURL?: string | null; state?: string; error?: string | null; integration?: { id: string; providerIdentifier?: string; name?: string } }

export class PostizError extends Error {
  status?: number;
  retryable: boolean;
  constructor(message: string, status?: number, retryable = false) { super(message); this.status = status; this.retryable = retryable; }
}

export class PostizClient {
  key: string;
  base: string;
  fetchFn: typeof fetch;
  // Llamadas de creación de publicaciones en la última hora (límite de Postiz: 90 por hora).
  private creates: number[] = [];
  createLimit: number;

  constructor(key: string, opts: { base?: string; fetchFn?: typeof fetch; createLimit?: number } = {}) {
    this.key = key;
    this.base = (opts.base || POSTIZ_BASE).replace(/\/+$/, "");
    this.fetchFn = opts.fetchFn || fetch;
    this.createLimit = opts.createLimit ?? 85;
  }

  private async call(method: string, path: string, body?: unknown, form?: FormData): Promise<any> {
    let res: Response;
    try {
      res = await this.fetchFn(this.base + path, {
        method,
        headers: { Authorization: this.key, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
        body: form ? form : body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(120000),
      });
    } catch (e: any) {
      throw new PostizError("No se pudo comunicar con Postiz: " + (e?.message || e), undefined, true);
    }
    const text = await res.text();
    let data: any = text;
    try { data = text ? JSON.parse(text) : null; } catch { /* texto */ }
    if (res.ok) return data;
    const detail = typeof data === "object" && data ? (Array.isArray(data.message) ? data.message.join("; ") : data.message || data.msg || data.error || "") : String(data || "").slice(0, 300);
    if (res.status === 401 && /subscription/i.test(String(detail))) throw new PostizError("Postiz rechazó la clave porque la cuenta de Postiz no tiene una suscripción activa («No subscription found»). Revisa tu plan en Postiz.", 401);
    if (res.status === 401) throw new PostizError("Postiz no acepta la clave API configurada. Revisa la clave de Postiz.", 401);
    if (res.status === 402) throw new PostizError("El plan de Postiz no tiene canales disponibles." + (detail ? " " + detail : ""), 402);
    if (res.status === 403) throw new PostizError("Postiz no permite esta acción con esta clave.", 403);
    if (res.status === 404) throw new PostizError("Postiz no encontró el recurso pedido." + (detail ? " " + detail : ""), 404);
    if (res.status === 413) throw new PostizError("El archivo es demasiado grande para Postiz.", 413);
    if (res.status === 429) throw new PostizError("Postiz alcanzó su límite de solicitudes por hora. Intenta de nuevo más tarde.", 429, true);
    if (res.status >= 500) throw new PostizError("Postiz respondió con un error temporal (HTTP " + res.status + ")." + (detail ? " " + detail : ""), res.status, true);
    throw new PostizError("Postiz rechazó la solicitud (HTTP " + res.status + ")" + (detail ? ": " + detail : "."), res.status);
  }

  isConnected() { return this.call("GET", "/is-connected"); }
  async listIntegrations(): Promise<PostizIntegration[]> {
    const d = await this.call("GET", "/integrations");
    return Array.isArray(d) ? d : Array.isArray(d?.integrations) ? d.integrations : [];
  }
  async connectLink(integration: string, redirectUrl?: string): Promise<string> {
    const d = await this.call("POST", "/integrations/connect", { integration, ...(redirectUrl ? { redirectUrl } : {}), allowMultiple: ["facebook", "instagram", "linkedin-page", "gmb"].includes(integration) });
    if (!d?.url) throw new PostizError("Postiz no devolvió el enlace para conectar.");
    return d.url;
  }
  async upload(data: Buffer, mime: string, filename: string): Promise<PostizMedia> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(data)], { type: mime }), filename || "archivo");
    const d = await this.call("POST", "/upload", undefined, form);
    if (!d?.id || !d?.path) throw new PostizError("Postiz no devolvió el archivo subido.");
    return { id: d.id, path: d.path };
  }
  async createPost(payload: any): Promise<{ postId: string; integration: string }[]> {
    const now = Date.now();
    this.creates = this.creates.filter((t) => now - t < 3600_000);
    if (this.creates.length >= this.createLimit) throw new PostizError("Se alcanzó el límite de Postiz de publicaciones por hora. Intenta de nuevo más tarde o programa la publicación.", 429, true);
    this.creates.push(now);
    const d = await this.call("POST", "/posts", payload);
    const arr = Array.isArray(d) ? d : Array.isArray(d?.posts) ? d.posts : d ? [d] : [];
    return arr.map((x: any) => ({ postId: x.postId || x.id, integration: typeof x.integration === "string" ? x.integration : x.integration?.id }));
  }
  async listPosts(start: Date, end: Date): Promise<PostizPost[]> {
    const d = await this.call("GET", "/posts?startDate=" + encodeURIComponent(start.toISOString()) + "&endDate=" + encodeURIComponent(end.toISOString()));
    return Array.isArray(d) ? d : Array.isArray(d?.posts) ? d.posts : [];
  }
  async deletePost(id: string): Promise<void> {
    try { await this.call("DELETE", "/posts/" + encodeURIComponent(id)); }
    catch (e) { if (e instanceof PostizError && e.status === 404) return; throw e; }
  }
}

export function toProviderError(e: unknown): ProviderError {
  if (e instanceof PostizError) return new ProviderError(e.message, e.retryable, e.status);
  if (e instanceof ProviderError) return e;
  return new ProviderError(String((e as any)?.message || e), true);
}
