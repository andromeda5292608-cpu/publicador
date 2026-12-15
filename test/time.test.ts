import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScheduleTime, formatBogota } from "../src/time.ts";

test("hora local de Bogotá sin zona = UTC-5", () => {
  assert.equal(parseScheduleTime("2026-12-20T10:00").toISOString(), "2026-12-20T15:00:00.000Z");
  assert.equal(parseScheduleTime("2026-12-20 10:30").toISOString(), "2026-12-20T15:30:00.000Z");
  assert.equal(parseScheduleTime("2026-12-20").toISOString(), "2026-12-20T14:00:00.000Z");
});

test("ISO con zona se respeta", () => {
  assert.equal(parseScheduleTime("2026-12-20T10:00:00Z").toISOString(), "2026-12-20T10:00:00.000Z");
  assert.equal(parseScheduleTime("2026-12-20T10:00:00+02:00").toISOString(), "2026-12-20T08:00:00.000Z");
});

test("vacío = ahora; inválido = error", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  assert.equal(parseScheduleTime(null, now), now);
  assert.equal(parseScheduleTime("ahora", now), now);
  assert.throws(() => parseScheduleTime("mañana temprano"));
});

test("formato Bogotá", () => {
  assert.equal(formatBogota("2026-12-20T15:00:00Z"), "2026-12-20 10:00 (hora Bogotá)");
});
