// Colombia (America/Bogota) es UTC-5 todo el año, sin horario de verano.
const OFFSET = "-05:00";

// Acepta ISO con zona ("2026-12-20T15:00:00Z", "...-05:00") o fecha/hora local de Bogotá ("2026-12-20T10:00", "2026-12-20 10:00").
export function parseScheduleTime(input: string | null | undefined, now = new Date()): Date {
  if (input === null || input === undefined || input === "" || input === "now" || input === "ahora") return now;
  const s = String(input).trim().replace(" ", "T");
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(s);
  let iso = s;
  if (!hasZone) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) iso = s + "T09:00:00" + OFFSET;
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) iso = s + ":00" + OFFSET;
    else iso = s + OFFSET;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) throw new Error("Fecha/hora no válida: " + input + " (usa por ejemplo 2026-12-20T10:00, hora de Bogotá)");
  return d;
}

export function formatBogota(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const date = typeof d === "string" ? new Date(d) : d;
  const local = new Date(date.getTime() - 5 * 3600 * 1000);
  return local.toISOString().slice(0, 16).replace("T", " ") + " (hora Bogotá)";
}
