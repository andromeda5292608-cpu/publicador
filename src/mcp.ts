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
    instructions: "Publicador de redes sociales de Empresa Inteligente. Usa list_accounts para ver las cuentas y sus ids; create_post para publicar ya o programar (hora de Bogotá si no indicas zona); upload_media para subir una imagen o video y usar su id o URL.",
  });

  server.registerTool("list_accounts", {
    title: "Listar cuentas conectadas",
    description: "Lista las cuentas de redes sociales conectadas (id, red, nombre y límites de la red).",
    inputSchema: {},
  }, async () => run(async () => {
    const limits = new Map(svc.listProviders().map((p) => [p.id, p.limits]));
    return (await svc.listAccounts()).map((a) => ({ id: a.id, red: a.providerName, provider: a.provider, nombre: a.name, usuario: a.handle, limites: limits.get(a.provider) }));
  }));

  server.registerTool("create_post", {
    title: "Crear o programar publicación",
    description: "Crea una publicación en una o varias cuentas. Sin scheduled_at se publica de inmediato. scheduled_at acepta ISO con zona (2026-12-20T15:00:00Z) o fecha/hora local de Bogotá (2026-12-20T10:00).",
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
    },
  }, async (a) => run(async () => {
    const media = [...(a.media_ids || []).map((id) => ({ mediaId: id })), ...(a.media_urls || []).map((url) => ({ url }))];
    const post = await svc.createPost({ text: a.text, accountIds: a.account_ids, media, scheduledAt: a.scheduled_at || null, options: a.tiktok ? { tiktok: a.tiktok } : {}, source: "mcp" });
    if (new Date(post.scheduled_at).getTime() <= Date.now() + 1000) {
      await publishSoon(scheduler);
      return svc.getPost(post.id);
    }
    return post;
  }));

  server.registerTool("list_posts", {
    title: "Listar publicaciones",
    description: "Lista publicaciones con su estado por cuenta y errores. Estados: scheduled, publishing, published, partial, failed, cancelled.",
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
    description: "Cancela los envíos pendientes de una publicación programada.",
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
