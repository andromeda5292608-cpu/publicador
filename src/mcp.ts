import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod";
import type { Service } from "./service.ts";
import { UserError } from "./service.ts";
import type { Scheduler } from "./scheduler.ts";

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}
function fail(e: any) {
  const msg = e instanceof UserError ? e.message + (e.details ? ": " + e.details.join(" ") : "") : "Error: " + (e?.message || e);
  return { content: [{ type: "text" as const, text: msg }], isError: true };
}
async function run(fn: () => Promise<unknown>) {
  try { return ok(await fn()); } catch (e) { return fail(e); }
}

// Publica ya lo que toca y espera hasta ~25 s para devolver el resultado.
export async function publishSoon(scheduler: Scheduler, waitMs = 25000) {
  await Promise.race([scheduler.tick(), new Promise((r) => setTimeout(r, waitMs))]);
}

export function createMcpServer(svc: Service, scheduler: Scheduler): McpServer {
  const server = new McpServer({ name: "publicador-empresa-inteligente", version: "1.0.0" }, {
    instructions: "Publicador de redes sociales de Empresa Inteligente. Usa list_accounts para ver las cuentas y sus ids; create_post para publicar ya o programar (hora de Bogotá si no indicas zona); upload_media para subir una imagen o video y usar su id o URL. Las cuentas marcadas via=postiz están conectadas en Postiz y se publican a través de Postiz (Facebook, Instagram, Threads, TikTok, YouTube, LinkedIn, Pinterest, etc.).",
  });

  server.registerTool("list_accounts", {
    title: "Listar cuentas conectadas",
    description: "Lista las cuentas de redes sociales conectadas (id, red, nombre y límites de la red). Incluye las cuentas conectadas en Postiz (via: \"postiz\", campo red = red social real), que se sincronizan solas desde Postiz. Para conectar una red nueva en Postiz, el dueño entra al panel del publicador → Cuentas y pulsa el botón de la red.",
    inputSchema: {},
  }, async () => run(async () => {
    const limits = new Map(svc.listProviders().map((p) => [p.id, p.limits]));
    const { NETWORK_LIMITS } = await import("./postiz-bridge.ts");
    return (await svc.listAccounts()).map((a: any) => a.via === "postiz"
      ? { id: a.id, red: a.networkName, provider: a.network, via: "postiz", nombre: a.name, usuario: a.handle, desactivada: a.disabled || undefined, limites: NETWORK_LIMITS[a.network] || {} }
      : { id: a.id, red: a.providerName, provider: a.provider, nombre: a.name, usuario: a.handle, limites: limits.get(a.provider) });
  }));

  server.registerTool("sync_postiz", {
    title: "Sincronizar cuentas desde Postiz",
    description: "Vuelve a leer los canales conectados en Postiz y los importa como cuentas del publicador. Devuelve cuántas se agregaron, actualizaron o quitaron.",
    inputSchema: {},
  }, async () => run(() => svc.postiz.sync()));

  server.registerTool("create_post", {
    title: "Crear o programar publicación",
    description: "Crea una publicación en una o varias cuentas. Sin scheduled_at se publica de inmediato. scheduled_at acepta ISO con zona (2026-12-20T15:00:00Z) o fecha/hora local de Bogotá (2026-12-20T10:00). En cuentas vía Postiz la publicación se entrega a Postiz, que la publica o la programa a esa hora; el estado pasa a scheduled/publishing y luego a published cuando Postiz confirma. Valores por defecto en Postiz: Instagram post_type=post; YouTube título=primera línea del texto y visibilidad pública; TikTok público, publicación directa, comentarios permitidos.",
    inputSchema: {
      text: z.string().describe("Texto de la publicación"),
      account_ids: z.array(z.string()).min(1).describe("Ids de las cuentas (de list_accounts)"),
      media_urls: z.array(z.string()).optional().describe("URLs públicas de imágenes o videos"),
      media_ids: z.array(z.string()).optional().describe("Ids de archivos subidos con upload_media"),
      scheduled_at: z.string().optional().describe("Fecha y hora para programar; vacío = publicar ya"),
      tiktok: z.object({
        privacy_level: z.string().optional().describe("PUBLIC_TO_EVERYONE, MUTUAL_FOLLOW_FRIENDS, FOLLOWER_OF_CREATOR o SELF_ONLY"),
        allow_comment: z.boolean().optional(), allow_duet: z.boolean().optional(), allow_stitch: z.boolean().optional(),
        brand_organic: z.boolean().optional(), brand_content: z.boolean().optional(),
      }).optional().describe("Opciones de TikTok (solo si publicas en TikTok)"),
      postiz: z.object({
        youtube: z.object({ title: z.string().optional(), type: z.enum(["public", "private", "unlisted"]).optional() }).optional(),
        instagram: z.object({ post_type: z.enum(["post", "story"]).optional() }).optional(),
        tiktok: z.object({ privacy_level: z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]).optional(), title: z.string().optional() }).optional(),
        pinterest: z.object({ board: z.string().optional().describe("Id del tablero"), title: z.string().optional(), link: z.string().optional() }).optional(),
        reddit: z.object({ subreddit: z.string().optional(), title: z.string().optional() }).optional(),
        discord: z.object({ channel: z.string().optional() }).optional(),
        slack: z.object({ channel: z.string().optional() }).optional(),
      }).optional().describe("Ajustes por red para cuentas conectadas vía Postiz (opcionales)"),
    },
  }, async (a) => run(async () => {
    const media = [...(a.media_ids || []).map((id) => ({ mediaId: id })), ...(a.media_urls || []).map((url) => ({ url }))];
    const post = await svc.createPost({ text: a.text, accountIds: a.account_ids, media, scheduledAt: a.scheduled_at || null, options: { ...(a.tiktok ? { tiktok: a.tiktok } : {}), ...(a.postiz ? { postiz: a.postiz } : {}) }, source: "mcp" });
    if (new Date(post.scheduled_at).getTime() <= Date.now() + 1000) {
      await publishSoon(scheduler);
      return svc.getPost(post.id);
    }
    return post;
  }));

  server.registerTool("list_posts", {
    title: "Listar publicaciones",
    description: "Lista publicaciones con su estado por cuenta y errores. Estados: scheduled, publishing, published, partial, failed, cancelled. En cuentas vía Postiz el estado se actualiza consultando Postiz (remote_id = id en Postiz, url = enlace en la red).",
    inputSchema: {
      status: z.string().optional().describe("Filtrar por estado (o varios separados por coma)"),
      limit: z.number().int().min(1).max(200).optional(),
    },
  }, async (a) => run(() => svc.listPosts({ status: a.status, limit: a.limit })));

  server.registerTool("get_post", {
    title: "Ver una publicación",
    description: "Devuelve una publicación con el estado de cada cuenta, enlaces y errores.",
    inputSchema: { id: z.string() },
  }, async (a) => run(() => svc.getPost(a.id)));

  server.registerTool("cancel_post", {
    title: "Cancelar publicación programada",
    description: "Cancela los envíos pendientes de una publicación programada. Si la publicación está programada en Postiz, también se borra allí.",
    inputSchema: { id: z.string() },
  }, async (a) => run(() => svc.cancelPost(a.id)));

  server.registerTool("upload_media", {
    title: "Subir imagen o video",
    description: "Guarda una imagen o video desde una URL pública o en base64 y devuelve su id y URL para usar en create_post.",
    inputSchema: {
      url: z.string().optional().describe("URL pública del archivo"),
      base64: z.string().optional().describe("Contenido del archivo en base64"),
      filename: z.string().optional(),
      mime_type: z.string().optional().describe("Por ejemplo image/jpeg o video/mp4"),
    },
  }, async (a) => run(async () => {
    if (a.url) return svc.importMediaFromUrl(a.url);
    if (a.base64) {
      const data = Buffer.from(a.base64.replace(/^data:[^,]+,/, ""), "base64");
      return svc.saveMedia(data, a.mime_type || "image/jpeg", a.filename || "archivo");
    }
    throw new UserError("Envía url o base64");
  }));

  return server;
}
