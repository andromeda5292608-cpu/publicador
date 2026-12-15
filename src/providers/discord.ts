import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, fileBlob } from "./http.ts";

export const discordProvider: Provider = {
  id: "discord",
  name: "Discord",
  kind: "token",
  help: "En tu servidor: Ajustes del canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL, y pégala aquí.",
  fields: [{ key: "webhookUrl", label: "URL del webhook del canal", type: "url", placeholder: "https://discord.com/api/webhooks/..." }],
  limits: { maxChars: 2000, maxMedia: 10 },
  async connect(v) {
    const url = (v.webhookUrl || "").trim();
    if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+/.test(url)) throw new ProviderError("La URL del webhook de Discord no es válida");
    const info = await api("Discord webhook", url);
    return { name: info.name || "Webhook de Discord", handle: "canal " + info.channel_id, credentials: { webhookUrl: url, guildId: info.guild_id, channelId: info.channel_id } };
  },
  async publish({ text, media, credentials, fetchMedia }) {
    const fd = new FormData();
    fd.set("payload_json", JSON.stringify({ content: text, allowed_mentions: { parse: [] } }));
    let i = 0;
    for (const m of media) {
      const f = await fetchMedia(m);
      fd.set("files[" + i + "]", fileBlob(f.data, f.mime), f.filename);
      i++;
    }
    const sep = credentials.webhookUrl.includes("?") ? "&" : "?";
    const msg = await api("Discord", credentials.webhookUrl + sep + "wait=true", { method: "POST", body: fd });
    const url = credentials.guildId ? "https://discord.com/channels/" + credentials.guildId + "/" + msg.channel_id + "/" + msg.id : undefined;
    return { id: msg.id, url };
  },
};
