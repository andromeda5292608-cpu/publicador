import type { Provider, MediaFile } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, fileBlob } from "./http.ts";

const T = (token: string, method: string) => "https://api.telegram.org/bot" + token + "/" + method;

export const telegramProvider: Provider = {
  id: "telegram",
  name: "Telegram",
  kind: "token",
  help: "Crea un bot con @BotFather, cópialo como administrador en tu canal o grupo y pega el token y el chat (por ejemplo @mi_canal o el id numérico).",
  fields: [
    { key: "botToken", label: "Token del bot (de @BotFather)", type: "password" },
    { key: "chatId", label: "Canal o chat (@mi_canal o id numérico)", type: "text", placeholder: "@mi_canal" },
  ],
  limits: { maxChars: 4096, maxMedia: 10 },
  async connect(v) {
    if (!v.botToken || !v.chatId) throw new ProviderError("Falta el token o el chat");
    const me = await api("Telegram getMe", T(v.botToken, "getMe"));
    const chat = await api("Telegram getChat", T(v.botToken, "getChat") + "?chat_id=" + encodeURIComponent(v.chatId));
    const c = chat.result || {};
    return {
      name: (c.title || c.first_name || v.chatId) + " (bot @" + me.result?.username + ")",
      handle: c.username ? "@" + c.username : String(c.id),
      credentials: { botToken: v.botToken, chatId: String(c.id ?? v.chatId), username: c.username || null },
    };
  },
  async publish({ text, media, credentials, fetchMedia }) {
    const { botToken, chatId, username } = credentials;
    const link = (r: any) => {
      const msg = Array.isArray(r.result) ? r.result[0] : r.result;
      return { id: String(msg?.message_id ?? ""), url: username && msg?.message_id ? "https://t.me/" + username + "/" + msg.message_id : undefined };
    };
    if (!media.length) {
      const r = await api("Telegram sendMessage", T(botToken, "sendMessage"), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text }),
      });
      return link(r);
    }
    const files: MediaFile[] = [];
    for (const m of media) files.push(await fetchMedia(m));
    const captionFits = text.length <= 1024;
    let result: any;
    if (media.length === 1) {
      const isVideo = media[0].type === "video";
      const fd = new FormData();
      fd.set("chat_id", chatId);
      if (captionFits && text) fd.set("caption", text);
      fd.set(isVideo ? "video" : "photo", fileBlob(files[0].data, files[0].mime), files[0].filename);
      result = await api("Telegram " + (isVideo ? "sendVideo" : "sendPhoto"), T(botToken, isVideo ? "sendVideo" : "sendPhoto"), { method: "POST", body: fd });
    } else {
      const fd = new FormData();
      fd.set("chat_id", chatId);
      const group = media.map((m, i) => ({ type: m.type === "video" ? "video" : "photo", media: "attach://f" + i, ...(i === 0 && captionFits && text ? { caption: text } : {}) }));
      fd.set("media", JSON.stringify(group));
      files.forEach((f, i) => fd.set("f" + i, fileBlob(f.data, f.mime), f.filename));
      result = await api("Telegram sendMediaGroup", T(botToken, "sendMediaGroup"), { method: "POST", body: fd });
    }
    if (!captionFits && text) {
      await api("Telegram sendMessage", T(botToken, "sendMessage"), {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text }),
      });
    }
    return link(result);
  },
};
