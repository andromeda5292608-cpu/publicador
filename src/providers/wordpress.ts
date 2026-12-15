import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, splitTitle } from "./http.ts";

const basic = (u: string, p: string) => "Basic " + Buffer.from(u + ":" + p).toString("base64");

export const wordpressProvider: Provider = {
  id: "wordpress",
  name: "WordPress",
  kind: "token",
  help: "En tu WordPress: Usuarios → Perfil → Contraseñas de aplicación → Añadir. La primera línea del texto será el título de la entrada; la primera imagen, la destacada.",
  fields: [
    { key: "siteUrl", label: "Dirección del sitio", type: "url", placeholder: "https://tusitio.com" },
    { key: "username", label: "Usuario", type: "text" },
    { key: "applicationPassword", label: "Contraseña de aplicación", type: "password" },
  ],
  limits: {},
  async connect(v) {
    const siteUrl = (v.siteUrl || "").trim().replace(/\/+$/, "");
    if (!/^https?:\/\//.test(siteUrl) || !v.username || !v.applicationPassword) throw new ProviderError("Faltan datos del sitio");
    const me = await api("WordPress", siteUrl + "/wp-json/wp/v2/users/me", { headers: { authorization: basic(v.username, v.applicationPassword) } });
    return { name: new URL(siteUrl).host + " (" + (me.name || v.username) + ")", credentials: { siteUrl, username: v.username, applicationPassword: v.applicationPassword } };
  },
  async publish({ text, media, credentials, fetchMedia }) {
    const auth = { authorization: basic(credentials.username, credentials.applicationPassword) };
    const { title, body } = splitTitle(text, 200);
    let featured: number | undefined;
    const extra: string[] = [];
    for (const m of media) {
      const f = await fetchMedia(m);
      const up = await api("WordPress medio", credentials.siteUrl + "/wp-json/wp/v2/media", {
        method: "POST",
        headers: { ...auth, "content-type": f.mime, "content-disposition": "attachment; filename=\"" + f.filename.replace(/"/g, "") + "\"" },
        body: new Uint8Array(f.data),
      });
      if (m.type === "image" && featured === undefined) featured = up.id;
      else extra.push(m.type === "video" ? "<video controls src=\"" + up.source_url + "\"></video>" : "<img src=\"" + up.source_url + "\" alt=\"\">");
    }
    const html = body.split(/\n{2,}/).map((p) => "<p>" + p.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>") + "</p>").join("\n") + extra.join("\n");
    const post = await api("WordPress entrada", credentials.siteUrl + "/wp-json/wp/v2/posts", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ title, content: html, status: "publish", ...(featured ? { featured_media: featured } : {}) }),
    });
    return { id: String(post.id), url: post.link };
  },
};
