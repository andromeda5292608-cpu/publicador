import { openDb } from "../src/db.ts";
import { loadConfig } from "../src/config.ts";
import { Service } from "../src/service.ts";
import { Scheduler } from "../src/scheduler.ts";
import { allProviders, providerMap } from "../src/providers/index.ts";
import type { Provider } from "../src/providers/types.ts";
import { ProviderError } from "../src/providers/types.ts";
import { hashPassword, sha256 } from "../src/security.ts";

export const ADMIN_PASSWORD = "clave-de-prueba-123";
export const BOOT_KEY = "pk_bootstrap_de_prueba_abcdefghijklmnopqrstuvwxyz";

// Proveedor que falla las primeras N veces (para probar reintentos).
export function flakyProvider(failTimes: number, retryable = true): Provider & { calls: number } {
  const p: any = {
    id: "flaky", name: "Inestable", kind: "test", help: "", limits: { maxChars: 50 }, calls: 0,
    async connect() { return { name: "Inestable", handle: "flaky", credentials: {} }; },
    async publish() {
      p.calls++;
      if (p.calls <= failTimes) throw new ProviderError("fallo " + p.calls, retryable);
      return { id: "ok" + p.calls, url: "https://ejemplo.invalid/" + p.calls };
    },
  };
  return p;
}

export async function setup(extra: Provider[] = [], env: Record<string, string> = {}) {
  const cfg = loadConfig({
    PORT: "0", BASE_URL: "http://127.0.0.1:0", SESSION_SECRET: "s", ENCRYPTION_KEY: "e",
    ADMIN_PASSWORD_HASH: hashPassword(ADMIN_PASSWORD), BOOTSTRAP_API_KEY_HASH: sha256(BOOT_KEY), CRON_SECRET: "cron-secreto", ...env,
  });
  const db = await openDb(undefined, undefined);
  const svc = new Service(db, cfg, providerMap([...allProviders, ...extra]));
  await svc.init();
  const scheduler = new Scheduler(svc);
  return { cfg, db, svc, scheduler };
}
