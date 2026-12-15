import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api } from "./http.ts";

const enc = new TextEncoder();

// Facetas de enlaces y hashtags (posiciones en bytes UTF-8).
export function buildFacets(text: string): any[] {
  const facets: any[] = [];
  const byteIndex = (i: number) => enc.encode(text.slice(0, i)).length;
  const urlRe = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text))) {
    facets.push({ index: { byteStart: byteIndex(m.index), byteEnd: byteIndex(m.index + m[0].length) }, features: [{ $type: "app.bsky.richtext.facet#link", uri: m[0] }] });
  }
  const tagRe = /(^|\s)#([\p{L}\p{N}_]+)/gu;
  while ((m = tagRe.exec(text))) {
    const start = m.index + m[1].length;
    facets.push({ index: { byteStart: byteIndex(start), byteEnd: byteIndex(start + 1 + m[2].length) }, features: [{ $type: "app.bsky.richtext.facet#tag", tag: m[2] }] });
  }
  return facets;
}

export function graphemeLength(text: string): number {
  const Seg = (Intl as any).Segmenter;
  if (!Seg) return [...text].length;
  return [...new Seg("es", { granularity: "grapheme" }).segment(text)].length;
}

async function session(service: string, identifier: string, password: string) {
  return api("Bluesky login", service + "/xrpc/com.atproto.server.createSession", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier, password }),
  });
}

export const blueskyProvider: Provider = {
  id: "bluesky",
  name: "Bluesky",
  kind: "token",
  help: "En Bluesky: Ajustes → Privacidad y seguridad → Contraseñas de aplicación → Agregar. Usa tu usuario (tunombre.bsky.social) y esa contraseña de aplicación (no tu contraseña normal).",
  fields: [
    { key: "handle", label: "Usuario", type: "text", placeholder: "tunombre.bsky.social" },
    { key: "appPassword", label: "Contraseña de aplicación", type: "password" },
    { key: "service", label: "Servidor (opcional)", type: "url", placeholder: "https://bsky.social", optional: true },
  ],
  limits: { maxChars: 300, maxMedia: 4 },
  async connect(v) {
    const service = (v.service || "https://bsky.social").trim().replace(/\/+$/, "");
    if (!v.handle || !v.appPassword) throw new ProviderError("Falta el usuario o la contraseña de aplicación");
    const s = await session(service, v.handle.trim().replace(/^@/, ""), v.appPassword.trim());
    return { name: s.handle, handle: "@" + s.handle, credentials: { service, handle: s.handle, did: s.did, appPassword: v.appPassword.trim() } };
  },
  async publish({ text, media, credentials, fetchMedia }) {
    if (graphemeLength(text) > 300) throw new ProviderError("Bluesky permite máximo 300 caracteres");
    const s = await session(credentials.service, credentials.did || credentials.handle, credentials.appPassword);
    const auth = { authorization: "Bearer " + s.accessJwt };
    const record: any = { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString(), langs: ["es"] };
    const facets = buildFacets(text);
    if (facets.length) record.facets = facets;
    const videos = media.filter((m) => m.type === "video");
    if (videos.length > 1 || (videos.length && media.length > 1)) throw new ProviderError("Bluesky: un solo video por publicación, sin imágenes");
    const blobs: any[] = [];
    for (const m of media) {
      const f = await fetchMedia(m);
      if (m.type === "image" && f.data.length > 1_000_000) throw new ProviderError("Bluesky: cada imagen debe pesar menos de 1 MB");
      const up = await api("Bluesky subir archivo", credentials.service + "/xrpc/com.atproto.repo.uploadBlob", {
        method: "POST", headers: { ...auth, "content-type": f.mime }, body: new Uint8Array(f.data),
      });
      blobs.push(up.blob);
    }
    if (videos.length) record.embed = { $type: "app.bsky.embed.video", video: blobs[0] };
    else if (blobs.length) record.embed = { $type: "app.bsky.embed.images", images: blobs.map((b) => ({ image: b, alt: "" })) };
    const r = await api("Bluesky publicar", credentials.service + "/xrpc/com.atproto.repo.createRecord", {
      method: "POST", headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ repo: s.did, collection: "app.bsky.feed.post", record }),
    });
    const rkey = String(r.uri).split("/").pop();
    return { id: r.uri, url: "https://bsky.app/profile/" + s.handle + "/post/" + rkey };
  },
};
