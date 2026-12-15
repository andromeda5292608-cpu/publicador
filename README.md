# Publicador · Empresa Inteligente

Publicador sencillo de redes sociales: **publicar ya o programar** en varias redes, con **API REST** y **servidor MCP** para que Claude Code, Grok u otra IA publiquen por ti. Nada de analítica, equipos ni IA de contenido.

Código propio: no reutiliza código de Postiz (AGPL-3.0); solo se usó como referencia de qué redes integrar.

## Qué hace
- Un solo administrador (contraseña) y panel en español.
- Conectar cuentas, redactar (texto + imágenes/videos subidos o por URL), elegir redes, publicar ya o programar (hora de Bogotá).
- Lista de programadas, publicadas, con errores y canceladas; reintentos automáticos (1, 5 y 15 min) y manuales.
- Claves API guardadas con hash SHA-256 y MCP en /mcp (HTTP streamable, sin sesión).
- Credenciales de las redes cifradas con AES-256-GCM.

## Redes
| Red | Cómo se conecta | Estado |
|---|---|---|
| Bluesky | usuario + contraseña de aplicación | lista |
| Telegram | token de @BotFather + canal | lista |
| Discord | URL de webhook del canal | lista |
| Mastodon | instancia + token de acceso | lista |
| Slack | Incoming Webhook | lista |
| WordPress | contraseña de aplicación | lista |
| DEV.to | API key | lista |
| Facebook (páginas), Instagram, Threads | OAuth de Meta | necesita app de Meta (META_*, INSTAGRAM_*, THREADS_*) |
| YouTube | OAuth de Google | necesita GOOGLE_CLIENT_ID/SECRET |
| TikTok | OAuth de TikTok | necesita TIKTOK_CLIENT_KEY/SECRET |
| LinkedIn (perfil) | OAuth de LinkedIn | necesita LINKEDIN_CLIENT_ID/SECRET |
| Pinterest | OAuth de Pinterest | necesita PINTEREST_APP_ID/SECRET |
| Reddit | OAuth de Reddit | necesita aprobación de Reddit + REDDIT_CLIENT_ID/SECRET |
| Prueba (simulado) | nada | para probar sin publicar |

X/Twitter no está incluido a propósito.

Dirección de retorno OAuth para cada app: BASE_URL/oauth/callback/<red> (facebook, instagram, threads, youtube, tiktok, linkedin, pinterest, reddit).

## Variables de entorno
- DATABASE_URL (Postgres), BASE_URL, NODE_ENV=production
- SESSION_SECRET, ENCRYPTION_KEY (no cambiar ENCRYPTION_KEY: se perderían las credenciales guardadas)
- ADMIN_PASSWORD_HASH (scrypt), BOOTSTRAP_API_KEY_HASH (sha256 de la clave inicial), CRON_SECRET
- REVIEWER_PASSWORD_HASH (acceso de revisor), CONTACT_EMAIL, TIKTOK_VERIFY_FILENAME + TIKTOK_VERIFY_CONTENT o TIKTOK_VERIFY_META, GOOGLE_SITE_VERIFICATION, FACEBOOK_DOMAIN_VERIFICATION
- Opcionales: MAX_UPLOAD_MB (50), MAX_ATTEMPTS (3), META_GRAPH_VERSION (v23.0), LINKEDIN_VERSION (202609), YOUTUBE_PRIVACY (public), TIKTOK_PRIVACY, PINTEREST_SANDBOX=1

Generar el hash de una contraseña:
~~~
node -e 'import("./src/security.ts").then(m=>console.log(m.hashPassword("TU_CONTRASEÑA")))'
~~~

## Programados
El servicio revisa cada 20 s mientras está despierto. En el plan gratis de Render se duerme tras 15 min sin visitas; /api/cron/tick (encabezado x-cron-secret) lo despierta y publica lo pendiente. El flujo .github/workflows/tick.yml lo llama cada 30 min. Para puntualidad al minuto: un pinger externo cada 5 min (por ejemplo cron-job.org) o un plan pago de Render.

## MCP
~~~
claude mcp add --transport http publicador https://TU_URL/mcp --header "Authorization: Bearer pk_TU_CLAVE"
~~~
Herramientas: list_accounts, create_post, list_posts, get_post, cancel_post, upload_media.

## API REST (Authorization: Bearer pk_...)
- GET /api/accounts · GET /api/providers
- POST /api/posts {text, accountIds, mediaUrls?, mediaIds?, scheduledAt?}  (scheduledAt vacío = ya; "2026-12-20T10:00" = hora de Bogotá)
- GET /api/posts?status=scheduled,failed · GET /api/posts/:id · POST /api/posts/:id/cancel · POST /api/posts/:id/retry
- POST /api/media (binario con content-type, o JSON {url} / {base64, filename, mime})

## Desarrollo
~~~
npm install
npm test            # pruebas con PGlite en memoria y proveedores simulados
npm run typecheck
PORT=3000 ADMIN_PASSWORD_HASH=... npm start   # sin DATABASE_URL usa PGlite en memoria
~~~

## Puente con Postiz

Las redes que requieren apps de desarrollador aprobadas (Facebook, Instagram, Threads, TikTok, YouTube, LinkedIn, Pinterest…) se conectan en Postiz y el publicador las usa a través de la API pública de Postiz.

- Variable `POSTIZ_API_KEY`: clave API de Postiz (opcional `POSTIZ_API_URL` para otra base).
- Panel → Cuentas: cuadrícula de redes. «Conectar» pide a Postiz un enlace de conexión (`POST /integrations/connect`) con retorno a `/postiz/retorno`, que sincroniza.
- «Sincronizar desde Postiz» importa los canales (`GET /integrations`) como cuentas con `provider = postiz` y marca `via: "postiz"`. X se omite.
- Al crear una publicación, los destinos de Postiz se envían a Postiz (`POST /upload`, `POST /posts`, tipo `now` o `schedule`). Estados del destino: `queued` (programada en Postiz), `publishing`, `published`, `failed`. El estado se actualiza con `GET /posts`.
- Cancelar, borrar o editar una publicación programada en Postiz la borra allí (`DELETE /posts/{id}`) y, al editar, la vuelve a crear.
- MCP: `list_accounts` muestra `via: "postiz"`; nueva herramienta `sync_postiz`; `create_post` acepta `postiz` con ajustes por red.
- Nota: el panel (`/app`) no cargaba porque `app.html` cerraba el script con `<\/script>`; corregido.
