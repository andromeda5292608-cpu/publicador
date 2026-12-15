import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, splitTitle } from "./http.ts";

const base = (env: Record<string, string | undefined>) => (env.PINTEREST_SANDBOX === "1" ? "https://api-sandbox.pinterest.com/v5" : "https://api.pinterest.com/v5");
const basic = (env: Record<string, string>) => "Basic " + Buffer.from(env.PINTEREST_APP_ID + ":" + env.PINTEREST_APP_SECRET).toString("base64");

async function refresh(credentials: any, env: Record<string, string | undefined>) {
  if (!credentials.expiresAt || credentials.expiresAt - Date.now() > 3 * 86400000) return undefined;
  const e = requireEnv(env, ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"]);
  const t = await api("Pinterest renovar token", "https://api.pinterest.com/v5/oauth/token", { method: "POST", headers: { authorization: basic(e) }, body: form({ grant_type: "refresh_token", refresh_token: credentials.refreshToken }) });
  return { ...credentials, accessToken: t.access_token, refreshToken: t.refresh_token || credentials.refreshToken, expiresAt: Date.now() + (t.expires_in || 2592000) * 1000 };
}

export const pinterestProvider: Provider = {
  id: "pinterest",
  name: "Pinterest",
  kind: "oauth",
  env: ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"],
  help: "Crea un Pin con una imagen en el tablero elegido. Primera línea = título.",
  review: "App en developers.pinterest.com (cuenta de empresa). Empieza con «Trial access», que solo deja crear pines en el entorno de pruebas (PINTEREST_SANDBOX=1); para publicar de verdad hay que pedir «Standard access», que Pinterest revisa con un video de demostración.",
  settingsFields: [
    { key: "boardId", label: "Id del tablero", type: "text" },
    { key: "link", label: "Enlace de destino (opcional)", type: "url", optional: true },
  ],
  limits: { requiresImage: true, noVideo: true, maxMedia: 1, maxChars: 500 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["PINTEREST_APP_ID"]);
    return "https://www.pinterest.com/oauth/?" + new URLSearchParams({ client_id: e.PINTEREST_APP_ID, redirect_uri: redirectUri, response_type: "code", state, scope: "boards:read,pins:read,pins:write,user_accounts:read" }).toString();
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["PINTEREST_APP_ID", "PINTEREST_APP_SECRET"]);
    const t = await api("Pinterest token", "https://api.pinterest.com/v5/oauth/token", { method: "POST", headers: { authorization: basic(e) }, body: form({ grant_type: "authorization_code", code, redirect_uri: redirectUri }) });
    const h = { authorization: "Bearer " + t.access_token };
    const me = await api("Pinterest perfil", base(env) + "/user_account", { headers: h });
    const boards = await api("Pinterest tableros", base(env) + "/boards?page_size=50", { headers: h });
    const first = boards.items?.[0];
    return [{ name: me.username, handle: "@" + me.username, credentials: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in || 2592000) * 1000 }, settings: { boardId: first?.id || "", boardName: first?.name || "" } }];
  },
  async publish({ text, media, credentials, settings, env }) {
    const img = media.find((m) => m.type === "image");
    if (!img) throw new ProviderError("Pinterest necesita una imagen");
    if (!settings.boardId) throw new ProviderError("Pinterest: falta elegir el tablero (Id del tablero en los ajustes de la cuenta)");
    const fresh = await refresh(credentials, env);
    const c = fresh || credentials;
    const { title, body } = splitTitle(text, 100);
    const pin = await api("Pinterest pin", base(env) + "/pins", {
      method: "POST", headers: { authorization: "Bearer " + c.accessToken, "content-type": "application/json" },
      body: JSON.stringify({ board_id: settings.boardId, title, description: (body || text).slice(0, 500), ...(settings.link ? { link: settings.link } : {}), media_source: { source_type: "image_url", url: img.url } }),
    });
    return { id: pin.id, url: "https://www.pinterest.com/pin/" + pin.id + "/", credentials: fresh };
  },
};
