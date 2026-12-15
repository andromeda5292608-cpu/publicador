import type { Provider, PublishInput } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, sleep } from "./http.ts";

const V = (env: Record<string, string | undefined>) => env.META_GRAPH_VERSION || "v23.0";
const q = (o: Record<string, string>) => new URLSearchParams(o).toString();

// Espera a que un contenedor de Instagram/Threads esté listo.
async function waitContainer(label: string, url: string, field: string, okValue = "FINISHED") {
  for (let i = 0; i < 60; i++) {
    const s = await api(label + " estado", url);
    const st = s[field];
    if (st === okValue || st === "PUBLISHED") return;
    if (st === "ERROR" || st === "EXPIRED") throw new ProviderError(label + ": el archivo no se pudo procesar (" + (s.error_message || st) + ")");
    await sleep(i < 5 ? 2000 : 5000);
  }
  throw new ProviderError(label + ": el archivo tardó demasiado en procesarse", true);
}

// ---------- Facebook (páginas) ----------
export const facebookProvider: Provider = {
  id: "facebook",
  name: "Facebook (páginas)",
  kind: "oauth",
  env: ["META_APP_ID", "META_APP_SECRET"],
  help: "Publica en las páginas de Facebook que administras.",
  review: "App de Meta (developers.facebook.com) con «Inicio de sesión con Facebook». En modo desarrollo funciona para tus propias páginas si tu usuario tiene un rol en la app; para cuentas de terceros pide revisión de pages_manage_posts, pages_read_engagement y pages_show_list.",
  limits: { maxChars: 63206, maxMedia: 10 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["META_APP_ID"]);
    return "https://www.facebook.com/" + V(env) + "/dialog/oauth?" + q({ client_id: e.META_APP_ID, redirect_uri: redirectUri, state, response_type: "code", scope: "pages_show_list,pages_manage_posts,pages_read_engagement,business_management,instagram_basic,instagram_content_publish", auth_type: "rerequest", ...(env.META_LOGIN_CONFIG_ID ? { config_id: env.META_LOGIN_CONFIG_ID } : {}) });
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["META_APP_ID", "META_APP_SECRET"]);
    const g = "https://graph.facebook.com/" + V(env);
    const short = await api("Facebook token", g + "/oauth/access_token?" + q({ client_id: e.META_APP_ID, client_secret: e.META_APP_SECRET, redirect_uri: redirectUri, code }));
    const long = await api("Facebook token largo", g + "/oauth/access_token?" + q({ grant_type: "fb_exchange_token", client_id: e.META_APP_ID, client_secret: e.META_APP_SECRET, fb_exchange_token: short.access_token }));
    const me = await api("Facebook usuario", g + "/me?" + q({ fields: "id", access_token: long.access_token }));
    const pages = await api("Facebook páginas", g + "/me/accounts?" + q({ fields: "id,name,access_token,username", limit: "100", access_token: long.access_token }));
    if (!pages.data?.length) throw new ProviderError("No encontré páginas de Facebook administradas por esta cuenta");
    return pages.data.map((p: any) => ({ name: p.name, handle: p.username ? "@" + p.username : p.id, credentials: { pageId: p.id, pageToken: p.access_token, fbUserId: me.id } }));
  },
  async publish({ text, media, credentials, env }) {
    const g = "https://graph.facebook.com/" + V(env);
    const { pageId, pageToken } = credentials;
    const videos = media.filter((m) => m.type === "video");
    if (videos.length) {
      if (media.length > 1) throw new ProviderError("Facebook: un video va solo, sin otros archivos");
      const r = await api("Facebook video", "https://graph-video.facebook.com/" + V(env) + "/" + pageId + "/videos", { method: "POST", body: form({ file_url: videos[0].url, description: text, access_token: pageToken }) });
      return { id: r.id, url: "https://www.facebook.com/" + pageId + "/videos/" + r.id };
    }
    if (media.length === 1) {
      const r = await api("Facebook foto", g + "/" + pageId + "/photos", { method: "POST", body: form({ url: media[0].url, caption: text, access_token: pageToken }) });
      return { id: r.post_id || r.id, url: "https://www.facebook.com/" + (r.post_id || r.id) };
    }
    const body: Record<string, string> = { message: text, access_token: pageToken };
    let i = 0;
    for (const m of media) {
      const ph = await api("Facebook foto", g + "/" + pageId + "/photos", { method: "POST", body: form({ url: m.url, published: "false", access_token: pageToken }) });
      body["attached_media[" + i++ + "]"] = JSON.stringify({ media_fbid: ph.id });
    }
    const r = await api("Facebook publicación", g + "/" + pageId + "/feed", { method: "POST", body: form(body) });
    return { id: r.id, url: "https://www.facebook.com/" + r.id };
  },
};

// ---------- Instagram (inicio de sesión con Instagram, cuenta profesional) ----------
async function igRefresh(credentials: any): Promise<any | undefined> {
  if (!credentials.expiresAt || credentials.expiresAt - Date.now() > 10 * 86400000) return undefined;
  const r = await api("Instagram renovar token", "https://graph.instagram.com/refresh_access_token?" + q({ grant_type: "ig_refresh_token", access_token: credentials.accessToken }));
  return { ...credentials, accessToken: r.access_token, expiresAt: Date.now() + (r.expires_in || 5184000) * 1000 };
}

export const instagramProvider: Provider = {
  id: "instagram",
  name: "Instagram",
  kind: "oauth",
  env: ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"],
  help: "Cuenta profesional (empresa o creador) de Instagram. Necesita imagen o video.",
  review: "App de Meta con el producto «API de Instagram con inicio de sesión de Instagram». En modo desarrollo funciona con tu cuenta agregada como evaluador (Instagram tester); para terceros pide revisión de instagram_business_basic e instagram_business_content_publish.",
  limits: { maxChars: 2200, requiresMedia: true, maxMedia: 10 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["INSTAGRAM_APP_ID"]);
    return "https://www.instagram.com/oauth/authorize?" + q({ client_id: e.INSTAGRAM_APP_ID, redirect_uri: redirectUri, response_type: "code", state, scope: "instagram_business_basic,instagram_business_content_publish" });
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["INSTAGRAM_APP_ID", "INSTAGRAM_APP_SECRET"]);
    const short = await api("Instagram token", "https://api.instagram.com/oauth/access_token", { method: "POST", body: form({ client_id: e.INSTAGRAM_APP_ID, client_secret: e.INSTAGRAM_APP_SECRET, grant_type: "authorization_code", redirect_uri: redirectUri, code: code.replace(/#_$/, "") }) });
    const long = await api("Instagram token largo", "https://graph.instagram.com/access_token?" + q({ grant_type: "ig_exchange_token", client_secret: e.INSTAGRAM_APP_SECRET, access_token: short.access_token }));
    const me = await api("Instagram perfil", "https://graph.instagram.com/" + V(env) + "/me?" + q({ fields: "user_id,username", access_token: long.access_token }));
    return [{ name: me.username, handle: "@" + me.username, credentials: { igUserId: String(me.user_id || short.user_id), accessToken: long.access_token, expiresAt: Date.now() + (long.expires_in || 5184000) * 1000 } }];
  },
  async publish({ text, media, credentials, env }: PublishInput) {
    if (!media.length) throw new ProviderError("Instagram necesita al menos una imagen o un video");
    // Cuenta de Instagram vinculada a una página de Facebook: se publica con la API de Instagram de la Graph API de Facebook y el token de la página.
    const viaPage = !!credentials.pageToken;
    const fresh = viaPage ? undefined : await igRefresh(credentials);
    const c = fresh || credentials;
    const g = (viaPage ? "https://graph.facebook.com/" : "https://graph.instagram.com/") + V(env);
    const tok = viaPage ? c.pageToken : c.accessToken;
    const create = (params: Record<string, string>) => api("Instagram contenedor", g + "/" + c.igUserId + "/media", { method: "POST", body: form({ ...params, access_token: tok }) });
    let containerId: string;
    if (media.length === 1) {
      const m = media[0];
      const r = await create(m.type === "video" ? { media_type: "REELS", video_url: m.url, caption: text } : { image_url: m.url, caption: text });
      containerId = r.id;
    } else {
      const children: string[] = [];
      for (const m of media) {
        const ch = await create(m.type === "video" ? { media_type: "VIDEO", video_url: m.url, is_carousel_item: "true" } : { image_url: m.url, is_carousel_item: "true" });
        await waitContainer("Instagram", g + "/" + ch.id + "?" + q({ fields: "status_code", access_token: tok }), "status_code");
        children.push(ch.id);
      }
      containerId = (await create({ media_type: "CAROUSEL", children: children.join(","), caption: text })).id;
    }
    await waitContainer("Instagram", g + "/" + containerId + "?" + q({ fields: "status_code", access_token: tok }), "status_code");
    const pub = await api("Instagram publicar", g + "/" + c.igUserId + "/media_publish", { method: "POST", body: form({ creation_id: containerId, access_token: tok }) });
    let url: string | undefined;
    try { url = (await api("Instagram enlace", g + "/" + pub.id + "?" + q({ fields: "permalink", access_token: tok }))).permalink; } catch { /* opcional */ }
    return { id: pub.id, url, credentials: fresh };
  },
};

// ---------- Threads ----------
async function thRefresh(credentials: any): Promise<any | undefined> {
  if (!credentials.expiresAt || credentials.expiresAt - Date.now() > 10 * 86400000) return undefined;
  const r = await api("Threads renovar token", "https://graph.threads.net/refresh_access_token?" + q({ grant_type: "th_refresh_token", access_token: credentials.accessToken }));
  return { ...credentials, accessToken: r.access_token, expiresAt: Date.now() + (r.expires_in || 5184000) * 1000 };
}

export const threadsProvider: Provider = {
  id: "threads",
  name: "Threads",
  kind: "oauth",
  env: ["THREADS_APP_ID", "THREADS_APP_SECRET"],
  help: "Publica texto, imágenes o video en tu perfil de Threads.",
  review: "App de Meta con el caso de uso «Acceder a la API de Threads». En modo desarrollo funciona con tu cuenta como evaluador de Threads; para terceros pide revisión de threads_basic y threads_content_publish.",
  limits: { maxChars: 500, maxMedia: 10 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["THREADS_APP_ID"]);
    return "https://threads.net/oauth/authorize?" + q({ client_id: e.THREADS_APP_ID, redirect_uri: redirectUri, scope: "threads_basic,threads_content_publish", response_type: "code", state });
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["THREADS_APP_ID", "THREADS_APP_SECRET"]);
    const short = await api("Threads token", "https://graph.threads.net/oauth/access_token", { method: "POST", body: form({ client_id: e.THREADS_APP_ID, client_secret: e.THREADS_APP_SECRET, grant_type: "authorization_code", redirect_uri: redirectUri, code: code.replace(/#_$/, "") }) });
    const long = await api("Threads token largo", "https://graph.threads.net/access_token?" + q({ grant_type: "th_exchange_token", client_secret: e.THREADS_APP_SECRET, access_token: short.access_token }));
    const me = await api("Threads perfil", "https://graph.threads.net/v1.0/me?" + q({ fields: "id,username", access_token: long.access_token }));
    return [{ name: me.username, handle: "@" + me.username, credentials: { userId: me.id, accessToken: long.access_token, expiresAt: Date.now() + (long.expires_in || 5184000) * 1000 } }];
  },
  async publish({ text, media, credentials }) {
    const fresh = await thRefresh(credentials);
    const c = fresh || credentials;
    const g = "https://graph.threads.net/v1.0";
    const tok = c.accessToken;
    const create = (params: Record<string, string>) => api("Threads contenedor", g + "/" + c.userId + "/threads", { method: "POST", body: form({ ...params, access_token: tok }) });
    const status = (id: string) => waitContainer("Threads", g + "/" + id + "?" + q({ fields: "status,error_message", access_token: tok }), "status");
    let id: string;
    if (!media.length) id = (await create({ media_type: "TEXT", text })).id;
    else if (media.length === 1) {
      const m = media[0];
      id = (await create(m.type === "video" ? { media_type: "VIDEO", video_url: m.url, text } : { media_type: "IMAGE", image_url: m.url, text })).id;
    } else {
      const children: string[] = [];
      for (const m of media) {
        const ch = await create(m.type === "video" ? { media_type: "VIDEO", video_url: m.url, is_carousel_item: "true" } : { media_type: "IMAGE", image_url: m.url, is_carousel_item: "true" });
        await status(ch.id);
        children.push(ch.id);
      }
      id = (await create({ media_type: "CAROUSEL", children: children.join(","), text })).id;
    }
    await status(id);
    const pub = await api("Threads publicar", g + "/" + c.userId + "/threads_publish", { method: "POST", body: form({ creation_id: id, access_token: tok }) });
    let url: string | undefined;
    try { url = (await api("Threads enlace", g + "/" + pub.id + "?" + q({ fields: "permalink", access_token: tok }))).permalink; } catch { /* opcional */ }
    return { id: pub.id, url, credentials: fresh };
  },
};
