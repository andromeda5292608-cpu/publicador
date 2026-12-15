import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, splitTitle } from "./http.ts";

export const devtoProvider: Provider = {
  id: "devto",
  name: "DEV.to",
  kind: "token",
  help: "En dev.to: Settings → Extensions → DEV Community API Keys → Generate API Key. La primera línea del texto es el título (markdown en el resto).",
  fields: [{ key: "apiKey", label: "API key de DEV", type: "password" }],
  limits: { noVideo: true, maxMedia: 1 },
  async connect(v) {
    if (!v.apiKey) throw new ProviderError("Falta la API key");
    const me = await api("DEV.to", "https://dev.to/api/users/me", { headers: { "api-key": v.apiKey, accept: "application/vnd.forem.api-v1+json" } });
    return { name: me.name || me.username, handle: "@" + me.username, credentials: { apiKey: v.apiKey } };
  },
  async publish({ text, media, credentials }) {
    const { title, body } = splitTitle(text, 128);
    const img = media.find((m) => m.type === "image");
    const r = await api("DEV.to", "https://dev.to/api/articles", {
      method: "POST",
      headers: { "api-key": credentials.apiKey, "content-type": "application/json", accept: "application/vnd.forem.api-v1+json" },
      body: JSON.stringify({ article: { title, body_markdown: body || title, published: true, ...(img ? { main_image: img.url } : {}) } }),
    });
    return { id: String(r.id), url: r.url };
  },
};
