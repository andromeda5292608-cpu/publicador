import crypto from "node:crypto";

const b64u = (b: Buffer) => b.toString("base64url");

export function newId(prefix = ""): string {
  return prefix + crypto.randomBytes(12).toString("base64url");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return "scrypt$" + b64u(salt) + "$" + b64u(hash);
}

export function verifyPassword(password: string, stored: string | undefined | null): boolean {
  if (!stored) return false;
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "base64url");
  const expected = Buffer.from(parts[2], "base64url");
  const got = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(got, expected);
}

export function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function generateApiKey(): { key: string; hash: string; prefix: string } {
  const key = "pk_" + crypto.randomBytes(32).toString("base64url");
  return { key, hash: sha256(key), prefix: key.slice(0, 10) };
}

export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Sesión firmada (sin estado). v = huella de la contraseña: si cambia la contraseña, las sesiones viejas dejan de valer.
export function signSession(secret: string, version: string, ttlMs = 1000 * 60 * 60 * 24 * 14, now = Date.now(), role = "admin"): string {
  const payload = b64u(Buffer.from(JSON.stringify({ exp: now + ttlMs, v: version, r: role })));
  const sig = b64u(crypto.createHmac("sha256", secret).update(payload).digest());
  return payload + "." + sig;
}

// Devuelve el contenido de la sesión si la firma es válida y no venció.
export function readSession(secret: string, token: string | undefined, now = Date.now()): { exp: number; v: string; r?: string } | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  const expected = b64u(crypto.createHmac("sha256", secret).update(payload).digest());
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof data.exp === "number" && data.exp > now ? data : null;
  } catch {
    return null;
  }
}

export function verifySession(secret: string, token: string | undefined, version: string, now = Date.now()): boolean {
  if (!token || !token.includes(".")) return false;
  const [payload, sig] = token.split(".");
  const expected = b64u(crypto.createHmac("sha256", secret).update(payload).digest());
  if (!safeEqual(sig, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof data.exp === "number" && data.exp > now && data.v === version;
  } catch {
    return false;
  }
}

// Cifrado de credenciales de redes (AES-256-GCM).
function keyFrom(secret: string): Buffer {
  return crypto.createHash("sha256").update("publicador:" + secret).digest();
}

export function encrypt(secret: string, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFrom(secret), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return "v1:" + b64u(iv) + ":" + b64u(cipher.getAuthTag()) + ":" + b64u(ct);
}

export function decrypt(secret: string, blob: string): string {
  const [v, iv, tag, ct] = blob.split(":");
  if (v !== "v1") throw new Error("Formato de credenciales desconocido");
  const d = crypto.createDecipheriv("aes-256-gcm", keyFrom(secret), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}
