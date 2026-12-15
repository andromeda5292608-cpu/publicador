import type { Provider } from "./types.ts";
import { ProviderError } from "./types.ts";
import crypto from "node:crypto";

// Proveedor simulado para pruebas: no publica en ninguna red.
export const testProvider: Provider = {
  id: "prueba",
  name: "Prueba (simulado)",
  kind: "test",
  help: "Cuenta de prueba: simula publicar sin tocar ninguna red. Sirve para probar la programación, la API y el MCP.",
  fields: [
    { key: "nombre", label: "Nombre de la cuenta", type: "text", placeholder: "Cuenta de prueba", optional: true },
    { key: "modo", label: "Modo (ok, fallar, fallar-definitivo)", type: "text", placeholder: "ok", optional: true },
  ],
  limits: { maxChars: 5000 },
  async connect(values) {
    const modo = (values.modo || "ok").trim();
    if (!["ok", "fallar", "fallar-definitivo"].includes(modo)) throw new ProviderError("Modo no válido: usa ok, fallar o fallar-definitivo");
    return { name: values.nombre?.trim() || "Cuenta de prueba", handle: "prueba:" + (values.nombre?.trim() || "Cuenta de prueba"), credentials: { modo } };
  },
  async publish({ credentials, text, media }) {
    if (credentials.modo === "fallar") throw new ProviderError("Fallo simulado (temporal)", true);
    if (credentials.modo === "fallar-definitivo") throw new ProviderError("Fallo simulado (definitivo)", false);
    const id = "sim_" + crypto.randomBytes(6).toString("hex");
    return { id, url: "https://ejemplo.invalid/prueba/" + id + "?chars=" + text.length + "&media=" + media.length };
  },
};
