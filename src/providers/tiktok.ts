import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, sleep, isRetryableStatus } from "./http.ts";

const API = "https://open.tiktokapis.com/v2";

async function refresh(credentials: any, env: Record<string, string | undefined>): Promise<any | undefined> {
  if (credentials.expiresAt && credentials.expiresAt - Date.now() > 10 * 60000) return undefined;
  const e = requireEnv(env, ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"]);
  const t = await api("TikTok renovar token", API + "/oauth/token/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ client_key: e.TIKTOK_CLIENT_KEY, client_secret: e.TIKTOK_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: credentials.refreshToken }) });
  if (!t.access_token) throw new ProviderError("TikTok: no se pudo renovar el token; vuelve a conectar la cuenta");
  return { ...credentials, accessToken: t.access_token, refreshToken: t.refresh_token || credentials.refreshToken, expiresAt: Date.now() + (t.expires_in || 86400) * 1000 };
}

export function chunkPlan(size: number): { chunkSize: number; count: number } {
  const MB = 1024 * 1024;
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

// Información del creador (apodo, opciones de privacidad, límites) que TikTok exige mostrar antes de publicar.
export async function tiktokCreatorInfo(credentials: any, env: Record<string, string | undefined>) {
  const fresh = await refresh(credentials, env);
  const c = fresh || credentials;
  const info = await api("TikTok creador", API + "/post/publish/creator_info/query/", { method: "POST", headers: { authorization: "Bearer " + c.accessToken, "content-type": "application/json; charset=UTF-8" }, body: "{}" });
  return { info: info.data || {}, fresh };
}

export const tiktokProvider: Provider = {
  id: "tiktok",
  name: "TikTok",
  kind: "oauth",
  env: ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"],
  help: "Publica un video en tu cuenta de TikTok (el texto es la descripción).",
  review: "App en developers.tiktok.com con «Login Kit» y «Content Posting API» (Direct Post). Sin auditoría solo deja publicar en privado (solo yo); para publicar en público TikTok tiene que aprobar la app.",
  limits: { requiresVideo: true, maxMedia: 1, maxChars: 2200 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["TIKTOK_CLIENT_KEY"]);
    return "https://www.tiktok.com/v2/auth/authorize/?" + new URLSearchParams({ client_key: e.TIKTOK_CLIENT_KEY, scope: "user.info.basic,video.publish", response_type: "code", redirect_uri: redirectUri, state }).toString();
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET"]);
    const t = await api("TikTok token", API + "/oauth/token/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ client_key: e.TIKTOK_CLIENT_KEY, client_secret: e.TIKTOK_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: redirectUri }) });
    if (!t.access_token) throw new ProviderError("TikTok no entregó el token: " + JSON.stringify(t).slice(0, 200));
    const u = await api("TikTok perfil", API + "/user/info/?fields=open_id,display_name", { headers: { authorization: "Bearer " + t.access_token } });
    const user = u.data?.user || {};
    return [{ name: user.display_name || "TikTok", handle: user.open_id, credentials: { openId: t.open_id, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in || 86400) * 1000 } }];
  },
  async publish({ text, media, credentials, fetchMedia, env, options: postOptions }) {
    const video = media.find((m) => m.type === "video");
    if (!video || media.length !== 1) throw new ProviderError("TikTok necesita exactamente un video");
    const o = (postOptions && postOptions.tiktok) || {};
    const fresh = await refresh(credentials, env);
    const c = fresh || credentials;
    const auth = { authorization: "Bearer " + c.accessToken, "content-type": "application/json; charset=UTF-8" };
    const info = await api("TikTok creador", API + "/post/publish/creator_info/query/", { method: "POST", headers: auth, body: "{}" });
    const options: string[] = info.data?.privacy_level_options || [];
    const wanted = o.privacy_level || env.TIKTOK_PRIVACY || "PUBLIC_TO_EVERYONE";
    if (o.privacy_level && !options.includes(o.privacy_level)) throw new ProviderError("TikTok: la privacidad elegida ya no está disponible para esta cuenta");
    const privacy = options.includes(wanted) ? wanted : options.includes("SELF_ONLY") ? "SELF_ONLY" : options[0] || "SELF_ONLY";
    const f = await fetchMedia(video);
    const plan = chunkPlan(f.data.length);
    const init = await api("TikTok iniciar", API + "/post/publish/video/init/", {
      method: "POST", headers: auth,
      body: JSON.stringify({ post_info: { title: text.slice(0, 2200), privacy_level: privacy, disable_comment: o.allow_comment === false || !!info.data?.comment_disabled, disable_duet: o.allow_duet === false || !!info.data?.duet_disabled, disable_stitch: o.allow_stitch === false || !!info.data?.stitch_disabled, brand_content_toggle: !!o.brand_content, brand_organic_toggle: !!o.brand_organic }, source_info: { source: "FILE_UPLOAD", video_size: f.data.length, chunk_size: plan.chunkSize, total_chunk_count: plan.count } }),
    });
    const uploadUrl = init.data?.upload_url;
    const publishId = init.data?.publish_id;
    if (!uploadUrl) throw new ProviderError("TikTok no devolvió la dirección de subida: " + JSON.stringify(init.error || init).slice(0, 200));
    for (let i = 0; i < plan.count; i++) {
      const start = i * plan.chunkSize;
      const end = i === plan.count - 1 ? f.data.length : start + plan.chunkSize;
      const res = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": f.mime || "video/mp4", "content-range": "bytes " + start + "-" + (end - 1) + "/" + f.data.length }, body: new Uint8Array(f.data.subarray(start, end)) });
      if (!res.ok) throw new ProviderError("TikTok subir video: HTTP " + res.status, isRetryableStatus(res.status), res.status);
    }
    for (let i = 0; i < 24; i++) {
      await sleep(5000);
      const s = await api("TikTok estado", API + "/post/publish/status/fetch/", { method: "POST", headers: auth, body: JSON.stringify({ publish_id: publishId }) });
      const st = s.data?.status;
      if (st === "PUBLISH_COMPLETE") break;
      if (st === "FAILED") throw new ProviderError("TikTok rechazó el video: " + (s.data?.fail_reason || "sin detalle"));
    }
    return { id: publishId, credentials: fresh };
  },
};
