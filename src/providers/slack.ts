import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { isRetryableStatus } from "./http.ts";

export const slackProvider: Provider = {
  id: "slack",
  name: "Slack",
  kind: "token",
  help: "Crea una app en api.slack.com/apps → Incoming Webhooks → activar → «Add New Webhook to Workspace», elige el canal y copia la URL.",
  fields: [
    { key: "webhookUrl", label: "URL del Incoming Webhook", type: "url", placeholder: "https://hooks.slack.com/services/..." },
    { key: "nombre", label: "Nombre (p. ej. #general)", type: "text", optional: true },
  ],
  limits: { maxChars: 3000 },
  async connect(v) {
    const url = (v.webhookUrl || "").trim();
    if (!/^https:\/\/hooks\.slack\.com\/services\//.test(url)) throw new ProviderError("La URL del webhook de Slack no es válida");
    return { name: v.nombre?.trim() || "Canal de Slack", credentials: { webhookUrl: url } };
  },
  async publish({ text, media, credentials }) {
    const blocks: any[] = [];
    if (text) blocks.push({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 3000) } });
    for (const m of media) {
      if (m.type === "image") blocks.push({ type: "image", image_url: m.url, alt_text: "imagen" });
      else blocks.push({ type: "section", text: { type: "mrkdwn", text: "<" + m.url + "|Ver video>" } });
    }
    const res = await fetch(credentials.webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: text || "Nueva publicación", blocks }) });
    const body = await res.text();
    if (!res.ok) throw new ProviderError("Slack: HTTP " + res.status + " " + body.slice(0, 200), isRetryableStatus(res.status), res.status);
    return {};
  },
};
