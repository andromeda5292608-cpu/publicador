import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, splitTitle, isRetryableStatus } from "./http.ts";

const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

async function accessToken(credentials: any, env: Record<string, string | undefined>): Promise<string> {
  const e = requireEnv(env, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  if (!credentials.refreshToken) throw new ProviderError("YouTube: falta el token de renovación; vuelve a conectar la cuenta");
  const r = await api("YouTube renovar token", "https://oauth2.googleapis.com/token", { method: "POST", body: form({ client_id: e.GOOGLE_CLIENT_ID, client_secret: e.GOOGLE_CLIENT_SECRET, refresh_token: credentials.refreshToken, grant_type: "refresh_token" }) });
  return r.access_token;
}

export const youtubeProvider: Provider = {
  id: "youtube",
  name: "YouTube",
  kind: "oauth",
  env: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  help: "Sube un video a tu canal (los verticales de menos de 3 minutos salen como Shorts). La primera línea del texto es el título.",
  review: "Proyecto en Google Cloud con «YouTube Data API v3» y un cliente OAuth web. En modo prueba funciona con tu correo como usuario de prueba, pero el permiso caduca cada 7 días y Google deja los videos de proyectos sin auditar en privado: para publicar en público hay que pasar la verificación de la app y la auditoría de la API de YouTube.",
  limits: { requiresVideo: true, maxMedia: 1, maxChars: 5000 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["GOOGLE_CLIENT_ID"]);
    return "https://accounts.google.com/o/oauth2/v2/auth?" + q({ client_id: e.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: "code", state, access_type: "offline", prompt: "consent", include_granted_scopes: "true", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly" });
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
    const t = await api("YouTube token", "https://oauth2.googleapis.com/token", { method: "POST", body: form({ code, client_id: e.GOOGLE_CLIENT_ID, client_secret: e.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri, grant_type: "authorization_code" }) });
    const ch = await api("YouTube canal", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", { headers: { authorization: "Bearer " + t.access_token } });
    const c = ch.items?.[0];
    if (!c) throw new ProviderError("Esta cuenta de Google no tiene canal de YouTube");
    return [{ name: c.snippet.title, handle: c.snippet.customUrl || c.id, credentials: { channelId: c.id, refreshToken: t.refresh_token } }];
  },
  async publish({ text, media, credentials, fetchMedia, env }) {
    const video = media.find((m) => m.type === "video");
    if (!video || media.length !== 1) throw new ProviderError("YouTube necesita exactamente un video");
    const token = await accessToken(credentials, env);
    const f = await fetchMedia(video);
    const { title, body } = splitTitle(text, 100);
    const privacy = env.YOUTUBE_PRIVACY || "public";
    const init = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      method: "POST",
      headers: { authorization: "Bearer " + token, "content-type": "application/json; charset=UTF-8", "x-upload-content-type": f.mime, "x-upload-content-length": String(f.data.length) },
      body: JSON.stringify({ snippet: { title, description: body || title, categoryId: "22" }, status: { privacyStatus: privacy, selfDeclaredMadeForKids: false } }),
    });
    if (!init.ok) throw new ProviderError("YouTube iniciar subida: HTTP " + init.status + " " + (await init.text()).slice(0, 300), isRetryableStatus(init.status), init.status);
    const location = init.headers.get("location");
    if (!location) throw new ProviderError("YouTube no devolvió la dirección de subida", true);
    const up = await api("YouTube subir video", location, { method: "PUT", headers: { "content-type": f.mime }, body: new Uint8Array(f.data) });
    return { id: up.id, url: "https://www.youtube.com/watch?v=" + up.id };
  },
};
