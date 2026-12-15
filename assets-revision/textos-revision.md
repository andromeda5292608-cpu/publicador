# App review texts — Publicador (Empresa Inteligente)

All texts in English, ready to paste. Live app: https://publicador-ei.onrender.com

## Common URLs
| Field | Value |
|---|---|
| App name | Publicador (or "Publicador Empresa Inteligente") |
| Website / Home page | https://publicador-ei.onrender.com/ |
| Privacy Policy URL | https://publicador-ei.onrender.com/privacy |
| Terms of Service URL | https://publicador-ei.onrender.com/terms |
| Data deletion instructions URL | https://publicador-ei.onrender.com/data-deletion |
| Meta Data Deletion Callback URL | https://publicador-ei.onrender.com/api/meta/data-deletion |
| Meta Deauthorize / Uninstall callback URL | https://publicador-ei.onrender.com/api/meta/deauthorize |
| App icon (1024x1024 PNG) | assets-revision/icono-1024.png |
| Category | Business / Productivity (Meta: "Business and Pages") |
| Contact email | andromeda5292608@gmail.com |
| Company | Empresa Inteligente, Colombia |

Spanish versions of the legal pages: /privacidad, /terminos, /borrar-datos (each page is bilingual).

## Redirect (OAuth callback) URIs
| Network | Redirect URI |
|---|---|
| Facebook Pages | https://publicador-ei.onrender.com/oauth/callback/facebook |
| Instagram (Instagram Login) | https://publicador-ei.onrender.com/oauth/callback/instagram |
| Threads | https://publicador-ei.onrender.com/oauth/callback/threads |
| YouTube (Google) | https://publicador-ei.onrender.com/oauth/callback/youtube |
| TikTok | https://publicador-ei.onrender.com/oauth/callback/tiktok |
| LinkedIn | https://publicador-ei.onrender.com/oauth/callback/linkedin |
| Pinterest | https://publicador-ei.onrender.com/oauth/callback/pinterest |
| Reddit | https://publicador-ei.onrender.com/oauth/callback/reddit |

## Short app description (≤ 100 chars)
Publish and schedule posts to your own business social media accounts from one place.

## Long app description
Publicador is a web tool by Empresa Inteligente (Colombia) that lets a business publish and schedule content on the social media accounts it owns or manages. The user signs in to the Publicador panel, connects each account through the network's official login, writes a post (text, images or a video), selects the destination accounts and either publishes immediately or schedules it for a date and time. The panel lists scheduled, published and failed posts with links to the published content, and retries temporary failures. Publicador only publishes content explicitly created by the user, to the accounts the user selects. It does not read private messages, follow, like or comment, does not analyze audiences, does not sell or share data and shows no ads. Access tokens are stored encrypted (AES-256-GCM) and are deleted when the user disconnects the account or requests deletion.

## Test credentials for reviewers
- Sign-in URL: https://publicador-ei.onrender.com/app
- Reviewer password: stored in secretos/revisor.json (field "password"). The reviewer account can connect accounts and publish, but cannot manage API keys or change the admin password.
- Paste in the review form: "Open https://publicador-ei.onrender.com/app and sign in with the password: <REVIEWER PASSWORD>. No username is needed."

---

## Meta — Facebook Pages
Product: Facebook Login (for Business or classic). Permissions requested by the code:
- pages_show_list
- pages_manage_posts
- pages_read_engagement
- business_management
(public_profile is granted by default.)

API calls used: GET /me, GET /me/accounts, POST /{page-id}/feed, POST /{page-id}/photos, POST /{page-id}/videos.

**pages_show_list** — After the user logs in with Facebook, Publicador lists the Pages the user manages so the user can choose which Page(s) to connect as publishing destinations. Each selected Page appears under "Cuentas" (Accounts).

**pages_manage_posts** — Used only to create the post the user wrote in Publicador on the Page the user selected: text posts (POST /{page-id}/feed), photo posts (POST /{page-id}/photos) and video posts (POST /{page-id}/videos), either immediately or at the time the user scheduled. Publicador never edits or deletes existing Page posts.

**pages_read_engagement** — Required by the Pages API together with pages_manage_posts to read the Page's basic data (name, username, Page access token) and the ID/permalink of the post just created, so Publicador can show the user a "View post" link. No engagement metrics are stored or shown.

**business_management** — Needed so that Pages owned through a Meta Business portfolio appear in GET /me/accounts and can be selected as destinations. Publicador does not read or change any Business Manager settings.

## Meta — Instagram (Instagram API with Instagram Login)
Permissions requested: instagram_business_basic, instagram_business_content_publish.
API calls: GET /me (user_id, username), POST /{ig-user-id}/media (image_url, video_url as REELS, carousel), GET /{container-id}?fields=status_code, POST /{ig-user-id}/media_publish, GET /{media-id}?fields=permalink, GET /refresh_access_token.

**instagram_business_basic** — Read the connected professional account's ID and username to show which account is connected and to address publishing calls to it.

**instagram_business_content_publish** — Publish the image, carousel or Reel the user created in Publicador to the user's own professional account, immediately or at the scheduled time. Media is provided as a public HTTPS URL served by Publicador.

## Meta — Threads
Permissions requested: threads_basic, threads_content_publish.
API calls: GET /me (id, username), POST /{user-id}/threads (TEXT, IMAGE, VIDEO, CAROUSEL), GET /{container-id}?fields=status, POST /{user-id}/threads_publish, GET /{id}?fields=permalink, GET /refresh_access_token.

**threads_basic** — Read the connected Threads profile ID and username to identify the account in the panel.

**threads_content_publish** — Publish the text, image or video post the user wrote in Publicador to the user's own Threads profile, immediately or at the scheduled time.

### Meta reviewer test steps (Facebook / Instagram / Threads)
1. Open https://publicador-ei.onrender.com/app and sign in with the reviewer password.
2. Go to "Cuentas" (Accounts) → on the Facebook (or Instagram / Threads) card click "Conectar" (Connect).
3. Log in with your test user, grant the requested permissions and select a test Page / professional account.
4. You return to "Cuentas" and the connected account is listed.
5. Go to "Publicar" (Publish). Write a text, optionally click "Subir archivo" to upload an image (Instagram requires an image or video), select the connected account under "Publicar en", leave "Ahora" (Now) and click "Publicar ahora".
6. You are taken to "Publicaciones" (Posts); the post shows status "Publicada" (Published) with a "Ver publicación" (View post) link to the content on Facebook / Instagram / Threads.
7. To test scheduling, choose "Programar" (Schedule), pick a time a few minutes ahead, click "Programar" and see it under the "Programadas" tab; it is published at that time.
8. To disconnect, go to "Cuentas" → "Desconectar". Data deletion: https://publicador-ei.onrender.com/data-deletion

Screencast to record: steps 1–6 for each permission (login, permission dialog, page selection, composing, publishing, and the resulting post opened on Facebook/Instagram/Threads).

---

## Google / YouTube
Google Cloud: enable "YouTube Data API v3"; OAuth client type "Web application"; authorized redirect URI above; authorized domain: publicador-ei.onrender.com (verify in Google Search Console with the meta tag via env GOOGLE_SITE_VERIFICATION).
Scopes requested:
- https://www.googleapis.com/auth/youtube.upload (sensitive)
- https://www.googleapis.com/auth/youtube.readonly (sensitive)

API calls: GET youtube/v3/channels?part=snippet&mine=true, POST upload/youtube/v3/videos?uploadType=resumable (snippet + status), PUT to the resumable upload URL.

**youtube.upload** — Upload the video the user selected in Publicador to the user's own YouTube channel, with the title (first line of the post) and description (rest of the text) the user wrote, immediately or at the scheduled time.

**youtube.readonly** — Read the authenticated user's own channel title and ID (channels.list mine=true) once at connection time, so the panel shows which channel is connected. No other YouTube data is read.

Limited Use statement (also on the privacy page): "Publicador's use and transfer to any other app of information received from Google APIs will adhere to Google API Services User Data Policy, including the Limited Use requirements."

### Google reviewer test steps
1. Open https://publicador-ei.onrender.com/app and sign in with the reviewer password.
2. "Cuentas" → YouTube → "Conectar" → choose a Google account with a YouTube channel → allow.
3. "Publicar" → first line = title, rest = description → "Subir archivo" to upload an .mp4 → select the YouTube account → "Publicar ahora".
4. "Publicaciones" shows "Publicada" with a link to the uploaded video.
Demo video for verification: show the OAuth consent screen with the app name and scopes, the URL bar with the client ID, and steps 2–4.

YouTube API Services audit (needed so uploads are not locked to private): use the YouTube API Services Audit and Quota Extension form; describe the use case as "upload of the owner's own videos to the owner's own channel, no data display or analytics".

---

## TikTok (Login Kit + Content Posting API, Direct Post)
Scopes requested: user.info.basic, video.publish.
API calls: POST /v2/oauth/token/, GET /v2/user/info/ (open_id, display_name), POST /v2/post/publish/creator_info/query/, POST /v2/post/publish/video/init/ (source FILE_UPLOAD), PUT upload_url, POST /v2/post/publish/status/fetch/.
Domain/URL verification: set env TIKTOK_VERIFY_FILENAME + TIKTOK_VERIFY_CONTENT (signature file served at /<file>, /terms/<file>, /privacy/<file>) or TIKTOK_VERIFY_META (meta tag on the home page).

**user.info.basic** — Show the connected creator's display name in the panel and identify the account.

**video.publish** — Directly post the video the user selected in Publicador to the user's own TikTok account, with the caption the user wrote, immediately or at the scheduled time.

Direct Post UX implemented (composer, when a TikTok account is selected): creator nickname from creator_info; maximum video duration; privacy level dropdown with the options returned by creator_info and no default (the user must choose); "Allow Comments / Duet / Stitch" checkboxes unchecked by default and disabled when the creator has them disabled; "Disclose commercial content" toggle with "Your brand" and "Branded content" options, labels "Promotional content" / "Paid partnership", branded content cannot be set to "Only me"; consent text "By posting, you agree to TikTok's Music Usage Confirmation" (plus Branded Content Policy when branded content is selected). Publishing status is polled after upload.

### TikTok reviewer test steps
1. Open https://publicador-ei.onrender.com/app, sign in with the reviewer password.
2. "Cuentas" → TikTok → "Conectar" → log in and authorize.
3. "Publicar" → write a caption → "Subir archivo" (.mp4) → select the TikTok account → choose the privacy level and options in the TikTok box → "Publicar ahora".
4. "Publicaciones" shows the post as "Publicada".
Demo video: record steps 2–4 including the TikTok box.

---

## LinkedIn (later)
Products: "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn" (self-serve).
Scopes: openid, profile, w_member_social.
API calls: POST /oauth/v2/accessToken, GET /v2/userinfo, POST /rest/images?action=initializeUpload, POST /rest/videos?action=initializeUpload / finalizeUpload, POST /rest/posts.
**w_member_social** — Create the post (text, images or a video) the user wrote in Publicador on the user's own LinkedIn profile, immediately or at the scheduled time.
**openid / profile** — Identify the member (sub, name) to set the post author and show the connected profile.

## Pinterest (later)
Scopes: boards:read, pins:read, pins:write, user_accounts:read.
API calls: POST /v5/oauth/token, GET /v5/user_account, GET /v5/boards, POST /v5/pins.
**boards:read** — List the user's boards so the user picks the destination board.
**pins:write** — Create a Pin with the image, title and description the user wrote in Publicador on the board the user chose.
**pins:read** — Read back the created Pin ID to link to it.
**user_accounts:read** — Show the connected Pinterest username.
Standard access request: describe "publishing the business's own Pins to its own boards"; attach a demo video of connect → compose → publish.

## Reddit (only if approved)
Scopes: identity, submit. Use: identify the user and submit the post the user wrote to the subreddit the user configured (default: the user's own profile).
