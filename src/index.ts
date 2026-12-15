import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { Service } from "./service.ts";
import { Scheduler } from "./scheduler.ts";
import { createApp } from "./app.ts";
import { providerMap } from "./providers/index.ts";

const cfg = loadConfig();
const db = await openDb(cfg.databaseUrl, process.env.PGLITE_DIR);
const svc = new Service(db, cfg, providerMap());
await svc.init();
const scheduler = new Scheduler(svc);
const app = createApp(svc, scheduler);

app.listen(cfg.port, () => {
  console.log("Publicador escuchando en " + cfg.baseUrl + (cfg.databaseUrl ? " (Postgres)" : " (PGlite local)"));
});

const loop = () => scheduler.tick().catch((e) => console.error("Error del programador:", e));
loop();
setInterval(loop, cfg.schedulerIntervalMs);
