import pg from "pg";

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

// Postgres en producción (DATABASE_URL). Sin DATABASE_URL usa PGlite (Postgres en memoria o en carpeta) para desarrollo y pruebas.
export async function openDb(url?: string, pgliteDir?: string): Promise<Db> {
  if (url) {
    const needsSsl = /\.render\.com|sslmode=require/.test(url);
    const pool = new pg.Pool({ connectionString: url, max: 5, ssl: needsSsl ? { rejectUnauthorized: false } : undefined });
    pool.on("error", (e) => console.error("Postgres (conexión inactiva):", e.message));
    return {
      query: async (sql, params) => (await pool.query(sql, params as any[])).rows,
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(pgliteDir);
  return {
    query: async (sql, params) => (await db.query(sql, params as any[])).rows as any[],
    close: () => db.close(),
  };
}

const SCHEMA = [
  "create table if not exists settings (key text primary key, value text not null)",
  "create table if not exists api_keys (id text primary key, name text not null, prefix text not null, hash text not null unique, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz)",
  "create table if not exists accounts (id text primary key, provider text not null, name text not null, handle text, credentials text not null, created_at timestamptz not null default now())",
  "create table if not exists media (id text primary key, filename text not null, mime text not null, size integer not null, data bytea not null, created_at timestamptz not null default now())",
  "create table if not exists posts (id text primary key, text text not null default '', media jsonb not null default '[]', scheduled_at timestamptz not null, status text not null, source text not null default 'ui', created_at timestamptz not null default now(), updated_at timestamptz not null default now())",
  "create table if not exists post_targets (id text primary key, post_id text not null references posts(id) on delete cascade, account_id text not null, provider text not null, account_name text not null, status text not null, attempts integer not null default 0, next_attempt_at timestamptz, claimed_at timestamptz, last_error text, remote_id text, remote_url text, published_at timestamptz)",
  "create index if not exists post_targets_status on post_targets(status, next_attempt_at)",
  "create index if not exists posts_sched on posts(status, scheduled_at)",
  "alter table posts add column if not exists options jsonb not null default '{}'",
  "create table if not exists data_deletion_requests (code text primary key, provider text not null, deleted integer not null default 0, created_at timestamptz not null default now())",
  "create table if not exists meta_page_selections (id text primary key, data text not null, created_at timestamptz not null default now())",
  "create table if not exists oauth_states (state text primary key, provider text not null, data text, created_at timestamptz not null default now())",
];

export async function migrate(db: Db): Promise<void> {
  for (const stmt of SCHEMA) await db.query(stmt);
}
