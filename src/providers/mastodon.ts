import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, fileBlob, sleep } from "./http.ts";

export const mastodonProvider: Provider = {
  id: "mastodon",
  name: "Mastodon",
  kind: "token",
  help: "En tu instancia: Preferencias → Desarrollo → Nueva aplicación, con permisos write:statuses y write:media (y read:accounts). Copia «Tu token de acceso».",
  fields: [
    { key: "instance", label: "Instancia", type: "url", placeholder: "https://mastodon.social" },
    { key: "accessToken", label: "Token de acceso", type: "password" },
  ],
  limits: { maxChars: 500, maxMedia: 4 },
  async connect(v) {
    const instance = (v.instance || "").trim().replace(/\/+$/, "");
    if (!/^https:\/\//.test(instance) || !v.accessToken) throw new ProviderError("Falta la instancia (https://...) o el token");
    const me = await api("Mastodon", instance + "/api/v1/accounts/verify_credentials", { headers: { authorization: "Bearer " + v.accessToken } });
    return { name: me.display_name || me.username, handle: "@" + me.acct + "@" + new URL(instance).host, credentials: { instance, accessToken: v.accessToken } };
  },
  async publish({ text, media, credentials, fetchMedia, idempotencyKey }) {
    const { instance, accessToken } = credentials;
    const auth = { authorization: "Bearer " + accessToken };
    const mediaIds: string[] = [];
    for (const m of media) {
      const f = await fetchMedia(m);
      const fd = new FormData();
      fd.set("file", fileBlob(f.data, f.mime), f.filename);
      let att = await api("Mastodon media", instance + "/api/v2/media", { method: "POST", headers: auth, body: fd });
      for (let i = 0; i < 60 && !att.url; i++) {
        await sleep(2000);
        att = await api("Mastodon media", instance + "/api/v1/media/" + att.id, { headers: auth });
      }
      if (!att.url) throw new ProviderError("Mastodon no terminó de procesar el archivo", true);
      mediaIds.push(att.id);
    }
    const st = await api("Mastodon", instance + "/api/v1/statuses", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json", "idempotency-key": idempotencyKey },
      body: JSON.stringify({ status: text, media_ids: mediaIds }),
    });
    return { id: st.id, url: st.url };
  },
};
