import type { Provider } from "./types.ts";
import { testProvider } from "./test.ts";
import { blueskyProvider } from "./bluesky.ts";
import { telegramProvider } from "./telegram.ts";
import { discordProvider } from "./discord.ts";
import { mastodonProvider } from "./mastodon.ts";
import { slackProvider } from "./slack.ts";
import { wordpressProvider } from "./wordpress.ts";
import { devtoProvider } from "./devto.ts";
import { facebookProvider, instagramProvider, threadsProvider } from "./meta.ts";
import { youtubeProvider } from "./google.ts";
import { tiktokProvider } from "./tiktok.ts";
import { linkedinProvider } from "./linkedin.ts";
import { pinterestProvider } from "./pinterest.ts";
import { redditProvider } from "./reddit.ts";

// X/Twitter no se incluye a propósito: regla del negocio, nunca publicar en X.
export const allProviders: Provider[] = [
  facebookProvider, instagramProvider, threadsProvider, tiktokProvider, youtubeProvider, linkedinProvider,
  pinterestProvider, blueskyProvider, telegramProvider, discordProvider, mastodonProvider, slackProvider,
  wordpressProvider, devtoProvider, redditProvider, testProvider,
];

export type ProviderMap = Map<string, Provider>;

export function providerMap(list: Provider[] = allProviders): ProviderMap {
  return new Map(list.map((p) => [p.id, p]));
}

export function isConfigured(p: Provider, env: Record<string, string | undefined>): boolean {
  return p.kind !== "oauth" || (p.env || []).every((k) => !!env[k]);
}
