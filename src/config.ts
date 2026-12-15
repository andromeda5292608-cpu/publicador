// Configuración leída de variables de entorno.
export interface Config {
  port: number;
  baseUrl: string;
  databaseUrl?: string;
  sessionSecret: string;
  encryptionKey: string;
  adminPasswordHash?: string;
  reviewerPasswordHash?: string;
  contactEmail: string;
  bootstrapApiKeyHash?: string;
  cronSecret?: string;
  schedulerIntervalMs: number;
  maxAttempts: number;
  env: Record<string, string | undefined>;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.PORT || 3000);
  const baseUrl = (env.BASE_URL || env.RENDER_EXTERNAL_URL || ("http://localhost:" + port)).replace(/\/+$/, "");
  const sessionSecret = env.SESSION_SECRET || "";
  const encryptionKey = env.ENCRYPTION_KEY || "";
  if (env.NODE_ENV === "production" && (!sessionSecret || !encryptionKey)) {
    throw new Error("Faltan SESSION_SECRET o ENCRYPTION_KEY en producción");
  }
  return {
    port,
    baseUrl,
    databaseUrl: env.DATABASE_URL || undefined,
    sessionSecret: sessionSecret || "dev-session-secret",
    encryptionKey: encryptionKey || "dev-encryption-key",
    adminPasswordHash: env.ADMIN_PASSWORD_HASH || undefined,
    reviewerPasswordHash: env.REVIEWER_PASSWORD_HASH || undefined,
    contactEmail: env.CONTACT_EMAIL || "andromeda5292608@gmail.com",
    bootstrapApiKeyHash: env.BOOTSTRAP_API_KEY_HASH || undefined,
    cronSecret: env.CRON_SECRET || undefined,
    schedulerIntervalMs: Number(env.SCHEDULER_INTERVAL_MS || 20000),
    maxAttempts: Number(env.MAX_ATTEMPTS || 3),
    env,
  };
}
