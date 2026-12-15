import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";

// Cuenta conectada a través de Postiz. La publicación real la hace el puente (src/postiz-bridge.ts),
// que envía la publicación a Postiz en el momento de crearla.
export const postizProvider: Provider = {
  id: "postiz",
  name: "Postiz",
  kind: "test",
  help: "Redes conectadas en Postiz (Facebook, Instagram, Threads, TikTok, YouTube, LinkedIn, Pinterest…).",
  limits: {},
  async publish() {
    throw new ProviderError("Las cuentas de Postiz se publican mediante el puente de Postiz", false);
  },
};
