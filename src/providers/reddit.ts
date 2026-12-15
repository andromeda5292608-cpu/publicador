import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, splitTitle } from "./http.ts";

const UA = "web:publicador-empresa-inteligente:1.0";
const basic = (e: Record<string, string>) => "Basic " + Buffer.from(e.REDDIT_CLIENT_ID + ":" + e.REDDIT_CLIENT_SECRET).toString("base64");

export const redditProvider: Provider = {
  id: "reddit",
  name: "Reddit",
  kind: "oauth",
  env: ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"],
  help: "Publica en tu perfil (u_tuusuario) o en el subreddit que pongas en los ajustes. Primera línea = título.",
  review: "Desde noviembre de 2025 Reddit exige pedir aprobación para acceso a la API («Responsible Builder Policy»). Con la aprobación, se crea una app tipo «web app» en reddit.com/prefs/apps.",
  settingsFields: [{ key: "subreddit", label: "Subreddit (sin r/)", type: "text" }],
  limits: { maxChars: 40000, maxMedia: 1 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["REDDIT_CLIENT_ID"]);
    return "https://www.reddit.com/api/v1/authorize?" + new URLSearchParams({ client_id: e.REDDIT_CLIENT_ID, response_type: "code", state, redirect_uri: redirectUri, duration: "permanent", scope: "identity submit" }).toString();
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"]);
    const t = await api("Reddit token", "https://www.reddit.com/api/v1/access_token", { method: "POST", headers: { authorization: basic(e), "user-agent": UA }, body: form({ grant_type: "authorization_code", code, redirect_uri: redirectUri }) });
    const me = await api("Reddit perfil", "https://oauth.reddit.com/api/v1/me", { headers: { authorization: "Bearer " + t.access_token, "user-agent": UA } });
    return [{ name: "u/" + me.name, handle: "u/" + me.name, credentials: { refreshToken: t.refresh_token }, settings: { subreddit: "u_" + me.name } }];
  },
  async publish({ text, media, credentials, settings, env }) {
    const e = requireEnv(env, ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"]);
    const t = await api("Reddit renovar token", "https://www.reddit.com/api/v1/access_token", { method: "POST", headers: { authorization: basic(e), "user-agent": UA }, body: form({ grant_type: "refresh_token", refresh_token: credentials.refreshToken }) });
    const { title, body } = splitTitle(text, 300);
    const sr = (settings.subreddit || "").replace(/^\/?r\//, "");
    if (!sr) throw new ProviderError("Reddit: falta el subreddit en los ajustes de la cuenta");
    const params: Record<string, string> = { sr, title, api_type: "json" };
    if (media.length) { params.kind = "link"; params.url = media[0].url; } else { params.kind = "self"; params.text = body; }
    const r = await api("Reddit publicar", "https://oauth.reddit.com/api/submit", { method: "POST", headers: { authorization: "Bearer " + t.access_token, "user-agent": UA }, body: form(params) });
    const errs = r.json?.errors;
    if (errs?.length) throw new ProviderError("Reddit: " + JSON.stringify(errs).slice(0, 300));
    return { id: r.json?.data?.name, url: r.json?.data?.url };
  },
};
