import type { Service } from "./service.ts";
import { ProviderError } from "./providers/types.ts";

const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const PUBLISH_TIMEOUT_MS = 10 * 60_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new ProviderError("Tiempo de espera agotado al publicar", true)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export class Scheduler {
  svc: Service;
  private running: Promise<{ processed: number }> | null = null;

  constructor(svc: Service) {
    this.svc = svc;
  }

  // Publica lo que ya toca. Si ya hay una ronda en curso, espera esa misma.
  tick(now?: Date): Promise<{ processed: number }> {
    if (this.running) return this.running;
    this.running = this.run(now).finally(() => { this.running = null; });
    return this.running;
  }

  private async run(nowArg?: Date): Promise<{ processed: number }> {
    const db = this.svc.db;
    const now = nowArg || new Date();
    // Recupera envíos que quedaron a medias (p. ej. si el servidor se reinició).
    await db.query("update post_targets set status='pending' where status='publishing' and claimed_at < $1", [new Date(now.getTime() - 15 * 60_000)]);
    const claimed = await db.query(
      "update post_targets set status='publishing', claimed_at=$1, attempts=attempts+1 where id in (" +
        "select t.id from post_targets t join posts p on p.id=t.post_id where t.status='pending' and coalesce(t.next_attempt_at, p.scheduled_at) <= $1 " +
        "order by coalesce(t.next_attempt_at, p.scheduled_at) limit 25) and status='pending' returning *",
      [now],
    );
    await db.query("update post_targets set status='pending' where status='publishing' and provider='postiz' and remote_id is null");
    const touched = new Set<string>();
    for (const t of claimed) {
      touched.add(t.post_id);
      if (t.provider === "postiz") continue; // las cuentas de Postiz las entrega el puente
      await this.publishTarget(t, now);
    }
    await this.svc.postiz.dispatchPending().catch((e) => console.error("Puente Postiz:", e?.message || e));
    await this.svc.postiz.refreshStatuses(true).catch(() => {});
    for (const id of touched) await this.svc.refreshPostStatus(id);
    return { processed: claimed.length };
  }

  private async publishTarget(t: any, now: Date) {
    const db = this.svc.db;
    const maxAttempts = this.svc.cfg.maxAttempts;
    try {
      const post = (await db.query("select * from posts where id=$1", [t.post_id]))[0];
      const acc = await this.svc.accountSecrets(t.account_id);
      if (!acc) throw new ProviderError("La cuenta ya no está conectada", false);
      const provider = this.svc.providers.get(t.provider);
      if (!provider) throw new ProviderError("Red no disponible: " + t.provider, false);
      const media = typeof post.media === "string" ? JSON.parse(post.media) : post.media;
      const result = await withTimeout(provider.publish({
        text: post.text, media, credentials: acc.credentials, settings: acc.settings,
        idempotencyKey: t.id, options: (typeof post.options === "string" ? JSON.parse(post.options) : post.options) || {}, fetchMedia: (m) => this.svc.fetchMedia(m), env: this.svc.cfg.env,
      }), PUBLISH_TIMEOUT_MS);
      if (result.credentials) await this.svc.updateAccountCredentials(t.account_id, result.credentials);
      await db.query("update post_targets set status='published', published_at=now(), remote_id=$2, remote_url=$3, last_error=null, next_attempt_at=null where id=$1", [t.id, result.id || null, result.url || null]);
    } catch (e: any) {
      const retryable = e instanceof ProviderError ? e.retryable : true;
      const msg = String(e?.message || e).slice(0, 1000);
      if (retryable && t.attempts < maxAttempts) {
        const wait = BACKOFF_MS[Math.min(t.attempts - 1, BACKOFF_MS.length - 1)];
        await db.query("update post_targets set status='pending', last_error=$2, next_attempt_at=$3 where id=$1", [t.id, msg + " (se reintentará)", new Date(now.getTime() + wait)]);
      } else {
        await db.query("update post_targets set status='failed', last_error=$2, next_attempt_at=null where id=$1", [t.id, msg]);
      }
    }
  }
}
