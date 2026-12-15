// Facebook: lista TODAS las páginas que administra el usuario (con paginación) y las páginas
// de sus portafolios comerciales (Business Manager), junto con la cuenta de Instagram profesional vinculada.
import { api } from "./http.ts";

export interface FbPageOption {
  id: string;
  name: string;
  username?: string;
  picture?: string;
  accessToken?: string;
  source: "me" | "business";
  business?: string;
  instagram?: { id: string; username?: string; picture?: string };
}

const PAGE_FIELDS = "id,name,username,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}";

async function allPages(label: string, first: string): Promise<any[]> {
  const out: any[] = [];
  let url: string | undefined = first;
  for (let i = 0; url && i < 50; i++) {
    const r: any = await api(label, url);
    if (Array.isArray(r.data)) out.push(...r.data);
    url = r.paging?.next;
  }
  return out;
}

function toOption(p: any, source: "me" | "business", business?: string): FbPageOption {
  const ig = p.instagram_business_account;
  return {
    id: String(p.id), name: p.name || String(p.id), username: p.username || undefined,
    picture: p.picture?.data?.url || undefined, accessToken: p.access_token || undefined,
    source, business,
    instagram: ig?.id ? { id: String(ig.id), username: ig.username || undefined, picture: ig.profile_picture_url || undefined } : undefined,
  };
}

export async function listAllFacebookPages(graph: string, userToken: string): Promise<{ pages: FbPageOption[]; notes: string[] }> {
  const tok = encodeURIComponent(userToken);
  const notes: string[] = [];
  const map = new Map<string, FbPageOption>();
  const mine = await allPages("Facebook páginas", graph + "/me/accounts?fields=" + encodeURIComponent(PAGE_FIELDS) + "&limit=100&access_token=" + tok);
  for (const p of mine) map.set(String(p.id), toOption(p, "me"));

  // Portafolios comerciales: solo si se concedió business_management. Si falla, se sigue con /me/accounts.
  let businesses: any[] = [];
  try {
    businesses = await allPages("Facebook portafolios", graph + "/me/businesses?fields=id,name&limit=100&access_token=" + tok);
  } catch (e: any) {
    notes.push("No se pudieron leer los portafolios comerciales (Business Manager): " + e.message);
  }
  for (const b of businesses) {
    for (const edge of ["owned_pages", "client_pages"]) {
      let list: any[] = [];
      try {
        list = await allPages("Facebook páginas del portafolio", graph + "/" + b.id + "/" + edge + "?fields=" + encodeURIComponent(PAGE_FIELDS) + "&limit=100&access_token=" + tok);
      } catch (e: any) {
        notes.push("Portafolio " + (b.name || b.id) + " (" + edge + "): " + e.message);
        continue;
      }
      for (const p of list) {
        const id = String(p.id);
        const prev = map.get(id);
        if (prev) { if (!prev.accessToken && p.access_token) prev.accessToken = p.access_token; continue; }
        map.set(id, toOption(p, "business", b.name || String(b.id)));
      }
    }
  }
  // Páginas sin token en la lista: se pide el token de página directamente.
  for (const p of map.values()) {
    if (p.accessToken) continue;
    try {
      const r = await api("Facebook token de página", graph + "/" + p.id + "?fields=" + encodeURIComponent("access_token,instagram_business_account{id,username,profile_picture_url},picture{url}") + "&access_token=" + tok);
      if (r.access_token) p.accessToken = r.access_token;
      if (!p.instagram && r.instagram_business_account?.id) p.instagram = { id: String(r.instagram_business_account.id), username: r.instagram_business_account.username, picture: r.instagram_business_account.profile_picture_url };
      if (!p.picture && r.picture?.data?.url) p.picture = r.picture.data.url;
    } catch { /* sin permiso sobre esa página */ }
  }
  return { pages: [...map.values()], notes };
}
