import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import { api, form, requireEnv, isRetryableStatus } from "./http.ts";

// LinkedIn usa formato «little text»: estos caracteres se escapan con barra invertida.
export function escapeLittleText(text: string): string {
  return text.replace(/[\\|{}@\[\]()<>#*_~]/g, (c) => "\\" + c);
}

const headers = (token: string, env: Record<string, string | undefined>) => ({
  authorization: "Bearer " + token,
  "linkedin-version": env.LINKEDIN_VERSION || "202609",
  "x-restli-protocol-version": "2.0.0",
  "content-type": "application/json",
});

export const linkedinProvider: Provider = {
  id: "linkedin",
  name: "LinkedIn (perfil)",
  kind: "oauth",
  env: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
  help: "Publica en tu perfil personal de LinkedIn (texto, imágenes o un video).",
  review: "App en linkedin.com/developers (pide asociarla a una página de empresa) con los productos «Share on LinkedIn» y «Sign In with LinkedIn using OpenID Connect», que se activan sin revisión. Publicar en páginas de empresa requiere «Community Management API», que sí pide revisión. El token dura 60 días: luego hay que reconectar.",
  limits: { maxChars: 3000, maxMedia: 9 },
  authUrl({ redirectUri, state, env }) {
    const e = requireEnv(env, ["LINKEDIN_CLIENT_ID"]);
    return "https://www.linkedin.com/oauth/v2/authorization?" + new URLSearchParams({ response_type: "code", client_id: e.LINKEDIN_CLIENT_ID, redirect_uri: redirectUri, state, scope: "openid profile w_member_social" }).toString();
  },
  async callback(code, { redirectUri, env }) {
    const e = requireEnv(env, ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"]);
    const t = await api("LinkedIn token", "https://www.linkedin.com/oauth/v2/accessToken", { method: "POST", body: form({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: e.LINKEDIN_CLIENT_ID, client_secret: e.LINKEDIN_CLIENT_SECRET }) });
    const me = await api("LinkedIn perfil", "https://api.linkedin.com/v2/userinfo", { headers: { authorization: "Bearer " + t.access_token } });
    return [{ name: me.name || "LinkedIn", handle: me.email || me.sub, credentials: { author: "urn:li:person:" + me.sub, accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in || 5184000) * 1000 } }];
  },
  async publish({ text, media, credentials, fetchMedia, env }) {
    if (credentials.expiresAt && credentials.expiresAt < Date.now()) throw new ProviderError("LinkedIn: el permiso venció (dura 60 días). Vuelve a conectar la cuenta.");
    const h = headers(credentials.accessToken, env);
    const author = credentials.author;
    const videos = media.filter((m) => m.type === "video");
    if (videos.length && media.length > 1) throw new ProviderError("LinkedIn: un video va solo, sin otros archivos");
    const ids: string[] = [];
    for (const m of media) {
      const f = await fetchMedia(m);
      if (m.type === "image") {
        const init = await api("LinkedIn imagen", "https://api.linkedin.com/rest/images?action=initializeUpload", { method: "POST", headers: h, body: JSON.stringify({ initializeUploadRequest: { owner: author } }) });
        const res = await fetch(init.value.uploadUrl, { method: "PUT", headers: { authorization: h.authorization }, body: new Uint8Array(f.data) });
        if (!res.ok) throw new ProviderError("LinkedIn subir imagen: HTTP " + res.status, isRetryableStatus(res.status), res.status);
        ids.push(init.value.image);
      } else {
        const init = await api("LinkedIn video", "https://api.linkedin.com/rest/videos?action=initializeUpload", { method: "POST", headers: h, body: JSON.stringify({ initializeUploadRequest: { owner: author, fileSizeBytes: f.data.length, uploadCaptions: false, uploadThumbnail: false } }) });
        const etags: string[] = [];
        for (const ins of init.value.uploadInstructions) {
          const res = await fetch(ins.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: new Uint8Array(f.data.subarray(ins.firstByte, ins.lastByte + 1)) });
          if (!res.ok) throw new ProviderError("LinkedIn subir video: HTTP " + res.status, isRetryableStatus(res.status), res.status);
          etags.push(res.headers.get("etag") || "");
        }
        await api("LinkedIn finalizar video", "https://api.linkedin.com/rest/videos?action=finalizeUpload", { method: "POST", headers: h, body: JSON.stringify({ finalizeUploadRequest: { video: init.value.video, uploadToken: init.value.uploadToken || "", uploadedPartIds: etags } }) });
        ids.push(init.value.video);
      }
    }
    const body: any = {
      author, commentary: escapeLittleText(text), visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false,
    };
    if (ids.length === 1) body.content = { media: { id: ids[0] } };
    else if (ids.length > 1) body.content = { multiImage: { images: ids.map((id) => ({ id })) } };
    const res = await fetch("https://api.linkedin.com/rest/posts", { method: "POST", headers: h, body: JSON.stringify(body) });
    if (!res.ok) throw new ProviderError("LinkedIn publicar: HTTP " + res.status + " " + (await res.text()).slice(0, 300), isRetryableStatus(res.status), res.status);
    const urn = res.headers.get("x-restli-id") || "";
    return { id: urn, url: urn ? "https://www.linkedin.com/feed/update/" + urn : undefined };
  },
};
