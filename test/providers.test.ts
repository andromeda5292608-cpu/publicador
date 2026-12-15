import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { buildFacets, graphemeLength } from "../src/providers/bluesky.ts";
import { escapeLittleText } from "../src/providers/linkedin.ts";
import { chunkPlan, tiktokProvider } from "../src/providers/tiktok.ts";
import { telegramProvider } from "../src/providers/telegram.ts";
import { mastodonProvider } from "../src/providers/mastodon.ts";
import { discordProvider } from "../src/providers/discord.ts";
import { allProviders } from "../src/providers/index.ts";
import { ProviderError } from "../src/providers/types.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Call = { url: string; init: any };
function mockFetch(handler: (url: string, init: any) => any) {
  const calls: Call[] = [];
  globalThis.fetch = (async (url: any, init: any = {}) => {
    calls.push({ url: String(url), init });
    const r = handler(String(url), init);
    const status = r?.status || 200;
    return new Response(JSON.stringify(r?.body ?? r), { status, headers: { "content-type": "application/json" } });
  }) as any;
  return calls;
}
const fetchMedia = async () => ({ data: Buffer.from("img"), mime: "image/png", filename: "a.png" });
const base = { settings: {}, idempotencyKey: "k1", fetchMedia, env: {} };

test("nunca incluye X/Twitter", () => {
  assert.equal(allProviders.some((p) => /^(x|twitter)$/i.test(p.id)), false);
});

test("Bluesky: facetas con posiciones en bytes", () => {
  const text = "Cañón 🚀 mira https://ejemplo.com/a #Ofertas";
  const f = buildFacets(text);
  const enc = new TextEncoder();
  const bytes = enc.encode(text);
  const link = f.find((x) => x.features[0].$type.endsWith("#link"));
  assert.equal(new TextDecoder().decode(bytes.slice(link.index.byteStart, link.index.byteEnd)), "https://ejemplo.com/a");
  const tag = f.find((x) => x.features[0].$type.endsWith("#tag"));
  assert.equal(new TextDecoder().decode(bytes.slice(tag.index.byteStart, tag.index.byteEnd)), "#Ofertas");
  assert.equal(graphemeLength("👍🏽ñ"), 2);
});

test("LinkedIn: escapa caracteres reservados", () => {
  assert.equal(escapeLittleText("Hola (precio) #promo @juan"), "Hola \\(precio\\) \\#promo \\@juan");
});

test("TikTok: plan de trozos", () => {
  assert.deepEqual(chunkPlan(1000), { chunkSize: 1000, count: 1 });
  const big = 100 * 1024 * 1024 + 5;
  const p = chunkPlan(big);
  assert.equal(p.chunkSize, 10 * 1024 * 1024);
  assert.equal(p.count, 10);
});

test("Telegram: texto con sendMessage", async () => {
  const calls = mockFetch(() => ({ ok: true, result: { message_id: 7 } }));
  const r = await telegramProvider.publish({ ...base, text: "Hola", media: [], credentials: { botToken: "T", chatId: "-100", username: "canal" } });
  assert.equal(calls[0].url, "https://api.telegram.org/botT/sendMessage");
  assert.deepEqual(JSON.parse(calls[0].init.body), { chat_id: "-100", text: "Hola" });
  assert.equal(r.url, "https://t.me/canal/7");
});

test("Telegram: imagen con sendPhoto y error 429 es reintentable", async () => {
  const calls = mockFetch(() => ({ ok: true, result: { message_id: 8 } }));
  await telegramProvider.publish({ ...base, text: "Foto", media: [{ url: "https://x/a.png", type: "image" }], credentials: { botToken: "T", chatId: "1" } });
  assert.ok(calls[0].url.endsWith("/sendPhoto"));
  assert.ok(calls[0].init.body instanceof FormData);
  mockFetch(() => ({ status: 429, body: { ok: false, description: "Too Many Requests" } }));
  await assert.rejects(telegramProvider.publish({ ...base, text: "x", media: [], credentials: { botToken: "T", chatId: "1" } }), (e: any) => e instanceof ProviderError && e.retryable === true);
  mockFetch(() => ({ status: 400, body: { ok: false, description: "chat not found" } }));
  await assert.rejects(telegramProvider.publish({ ...base, text: "x", media: [], credentials: { botToken: "T", chatId: "1" } }), (e: any) => e.retryable === false);
});

test("Mastodon: sube medio y publica con idempotencia", async () => {
  const calls = mockFetch((url) => {
    if (url.endsWith("/api/v2/media")) return { id: "m1", url: "https://i/m1.png" };
    return { id: "s1", url: "https://masto/@yo/s1" };
  });
  const r = await mastodonProvider.publish({ ...base, text: "Hola", media: [{ url: "https://x/a.png", type: "image" }], credentials: { instance: "https://masto", accessToken: "tok" } });
  assert.equal(calls.length, 2);
  const body = JSON.parse(calls[1].init.body);
  assert.deepEqual(body, { status: "Hola", media_ids: ["m1"] });
  assert.equal(calls[1].init.headers["idempotency-key"], "k1");
  assert.equal(r.url, "https://masto/@yo/s1");
});

test("Discord: valida la URL del webhook", async () => {
  await assert.rejects(discordProvider.connect!({ webhookUrl: "https://ejemplo.com/hook" }, {}), /no es válida/);
  const calls = mockFetch(() => ({ id: "9", channel_id: "5" }));
  const r = await discordProvider.publish({ ...base, text: "Hola", media: [], credentials: { webhookUrl: "https://discord.com/api/webhooks/1/abc", guildId: "3" } });
  assert.ok(calls[0].url.endsWith("?wait=true"));
  assert.equal(r.url, "https://discord.com/channels/3/5/9");
});

test("Proveedores OAuth sin credenciales de app avisan qué falta", () => {
  const ig = allProviders.find((p) => p.id === "instagram")!;
  assert.throws(() => ig.authUrl!({ redirectUri: "https://x/cb", state: "s", env: {} }), /INSTAGRAM_APP_ID/);
  const url = ig.authUrl!({ redirectUri: "https://x/cb", state: "s", env: { INSTAGRAM_APP_ID: "123" } });
  assert.ok(url.startsWith("https://www.instagram.com/oauth/authorize?") && url.includes("client_id=123") && url.includes("state=s"));
});

test("TikTok: usa la privacidad y permisos que eligió el usuario", async () => {
  const calls = mockFetch((url) => {
    if (url.includes("creator_info")) return { data: { privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], comment_disabled: false, duet_disabled: true, stitch_disabled: false } };
    if (url.includes("/video/init/")) return { data: { upload_url: "https://upload.tiktok/x", publish_id: "pub1" } };
    if (url.includes("status/fetch")) return { data: { status: "PUBLISH_COMPLETE" } };
    return {};
  });
  const r = await tiktokProvider.publish({ ...base, text: "Video", media: [{ url: "https://x/v.mp4", type: "video" }],
    fetchMedia: async () => ({ data: Buffer.from("vid"), mime: "video/mp4", filename: "v.mp4" }),
    credentials: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 86400000 },
    options: { tiktok: { privacy_level: "SELF_ONLY", allow_comment: true, allow_duet: true, allow_stitch: false, brand_organic: true } } });
  const init = JSON.parse(calls.find((c) => c.url.includes("/video/init/"))!.init.body);
  assert.equal(init.post_info.privacy_level, "SELF_ONLY");
  assert.equal(init.post_info.disable_comment, false);
  assert.equal(init.post_info.disable_duet, true);
  assert.equal(init.post_info.disable_stitch, true);
  assert.equal(init.post_info.brand_organic_toggle, true);
  assert.equal(init.post_info.brand_content_toggle, false);
  assert.equal(r.id, "pub1");
});
