import { ProviderError } from "./types.ts";

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

// fetch + JSON con errores claros. Los 5xx/429 y fallos de red se reintentan.
export async function api(label: string, url: string, init: RequestInit = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e: any) {
    throw new ProviderError(label + ": error de red (" + (e?.message || e) + ")", true);
  }
  const text = await res.text();
  let body: any = text;
  try { body = text ? JSON.parse(text) : {}; } catch { /* texto plano */ }
  if (!res.ok) {
    const detail = typeof body === "string" ? body.slice(0, 300) : JSON.stringify(body?.error ?? body).slice(0, 400);
    throw new ProviderError(label + ": HTTP " + res.status + " " + detail, isRetryableStatus(res.status), res.status);
  }
  return body;
}

export function form(data: Record<string, string>): URLSearchParams {
  return new URLSearchParams(data);
}

export function fileBlob(data: Buffer, mime: string): Blob {
  return new Blob([new Uint8Array(data)], { type: mime });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function requireEnv(env: Record<string, string | undefined>, keys: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const k of keys) {
    const v = env[k];
    if (!v) missing.push(k); else out[k] = v;
  }
  if (missing.length) throw new ProviderError("Falta configurar en el servidor: " + missing.join(", "), false);
  return out;
}

// Título = primera línea (para YouTube, WordPress, Dev.to, Reddit).
export function splitTitle(text: string, max = 100): { title: string; body: string } {
  const lines = text.trim().split("\n");
  let title = (lines[0] || "").trim();
  if (title.length > max) title = title.slice(0, max - 1).trimEnd() + "…";
  const body = lines.slice(1).join("\n").trim();
  return { title: title || "Publicación", body };
}
