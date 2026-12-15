import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, flakyProvider } from "./helpers.ts";

test("programar: no publica antes de la hora y publica después", async () => {
  const { svc, scheduler, db } = await setup();
  const acc = await svc.connectWithToken("prueba", { nombre: "Demo" });
  const when = new Date(Date.now() + 3600_000);
  const post = await svc.createPost({ text: "Hola mundo", accountIds: [acc.id], scheduledAt: when.toISOString() });
  assert.equal(post.status, "scheduled");
  assert.equal((await scheduler.tick(new Date())).processed, 0);
  assert.equal((await svc.getPost(post.id)).status, "scheduled");
  const r = await scheduler.tick(new Date(when.getTime() + 1000));
  assert.equal(r.processed, 1);
  const done = await svc.getPost(post.id);
  assert.equal(done.status, "published");
  assert.equal(done.targets[0].status, "published");
  assert.ok(done.targets[0].url);
  await db.close();
});

test("reintentos con espera creciente y fallo definitivo", async () => {
  const flaky = flakyProvider(10, true);
  const { svc, scheduler, db } = await setup([flaky]);
  const acc = await svc.connectWithToken("flaky", {});
  const post = await svc.createPost({ text: "x", accountIds: [acc.id] });
  let now = new Date(Date.now() + 1000);
  await scheduler.tick(now);
  let p = await svc.getPost(post.id);
  assert.equal(p.targets[0].status, "pending");
  assert.equal(p.targets[0].attempts, 1);
  assert.equal(p.status, "publishing");
  assert.match(p.targets[0].error!, /se reintentará/);
  // Antes de la espera no reintenta.
  assert.equal((await scheduler.tick(new Date(now.getTime() + 30_000))).processed, 0);
  now = new Date(now.getTime() + 61_000);
  await scheduler.tick(now);
  now = new Date(now.getTime() + 5 * 60_000 + 1000);
  await scheduler.tick(now);
  p = await svc.getPost(post.id);
  assert.equal(p.targets[0].attempts, 3);
  assert.equal(p.targets[0].status, "failed");
  assert.equal(p.status, "failed");
  assert.equal(flaky.calls, 3);
  await db.close();
});

test("se recupera tras un fallo temporal", async () => {
  const flaky = flakyProvider(1, true);
  const { svc, scheduler, db } = await setup([flaky]);
  const acc = await svc.connectWithToken("flaky", {});
  const post = await svc.createPost({ text: "x", accountIds: [acc.id] });
  const t0 = new Date(Date.now() + 1000);
  await scheduler.tick(t0);
  await scheduler.tick(new Date(t0.getTime() + 61_000));
  const p = await svc.getPost(post.id);
  assert.equal(p.status, "published");
  assert.equal(p.targets[0].attempts, 2);
  await db.close();
});

test("errores no reintentables fallan de una vez; resultado parcial", async () => {
  const { svc, scheduler, db } = await setup();
  const ok = await svc.connectWithToken("prueba", { nombre: "Bien" });
  const bad = await svc.connectWithToken("prueba", { nombre: "Mal", modo: "fallar-definitivo" });
  const post = await svc.createPost({ text: "x", accountIds: [ok.id, bad.id] });
  await scheduler.tick(new Date(Date.now() + 1000));
  const p = await svc.getPost(post.id);
  assert.equal(p.status, "partial");
  const failed = p.targets.find((t) => t.status === "failed")!;
  assert.equal(failed.attempts, 1);
  assert.match(failed.error!, /definitivo/);
  // Reintento manual
  await svc.retryPost(post.id);
  assert.equal((await svc.getPost(post.id)).targets.find((t) => t.account_name === "Mal")!.status, "pending");
  await db.close();
});

test("cancelar una programada", async () => {
  const { svc, scheduler, db } = await setup();
  const acc = await svc.connectWithToken("prueba", {});
  const post = await svc.createPost({ text: "x", accountIds: [acc.id], scheduledAt: "2099-01-01T10:00" }).catch((e) => e);
  assert.match(String(post.message), /un año/);
  const when = new Date(Date.now() + 86400_000).toISOString();
  const p1 = await svc.createPost({ text: "x", accountIds: [acc.id], scheduledAt: when });
  const c = await svc.cancelPost(p1.id);
  assert.equal(c.status, "cancelled");
  assert.equal((await scheduler.tick(new Date(Date.now() + 2 * 86400_000))).processed, 0);
  await assert.rejects(svc.cancelPost(p1.id), /pendientes/);
  await db.close();
});

test("validación por red", async () => {
  const { svc, db } = await setup();
  const accounts = await svc.saveAccounts("bluesky", [{ name: "b", handle: "@b", credentials: {} }]);
  const ig = await svc.saveAccounts("instagram", [{ name: "i", handle: "@i", credentials: {} }]);
  const yt = await svc.saveAccounts("youtube", [{ name: "y", handle: "y", credentials: {} }]);
  await assert.rejects(svc.createPost({ text: "a".repeat(301), accountIds: [accounts[0].id] }), (e: any) => e.details.some((d: string) => /300/.test(d)));
  await assert.rejects(svc.createPost({ text: "hola", accountIds: [ig[0].id] }), (e: any) => e.details.some((d: string) => /imagen o un video/.test(d)));
  await assert.rejects(svc.createPost({ text: "hola", accountIds: [yt[0].id], media: ["https://x/foto.jpg"] }), (e: any) => e.details.some((d: string) => /un video/.test(d)));
  const okp = await svc.createPost({ text: "hola", accountIds: [yt[0].id], media: ["https://x/video.mp4"], scheduledAt: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(okp.media[0].type, "video");
  await assert.rejects(svc.createPost({ text: "", accountIds: [accounts[0].id] }), /requisitos/);
  await assert.rejects(svc.createPost({ text: "x", accountIds: [] }), /al menos una cuenta/);
  await db.close();
});

test("las credenciales quedan cifradas en la base", async () => {
  const { svc, db } = await setup();
  await svc.connectWithToken("prueba", { nombre: "Secreta", modo: "ok" });
  const rows = await db.query("select credentials from accounts");
  assert.ok(rows[0].credentials.startsWith("v1:"));
  assert.ok(!rows[0].credentials.includes("modo"));
  await db.close();
});
