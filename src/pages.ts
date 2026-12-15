// Páginas públicas (sin inicio de sesión) en español e inglés: inicio, privacidad, términos y borrado de datos.
import type { Config } from "./config.ts";

const UPDATED_ES = "15 de diciembre de 2026";
const UPDATED_EN = "December 15, 2026";

export function esc(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function head(cfg: Config, title: string): string {
  const env = cfg.env;
  const metas: string[] = [];
  if (env.TIKTOK_VERIFY_META) metas.push("<meta name=\"tiktok-developers-site-verification\" content=\"" + esc(env.TIKTOK_VERIFY_META) + "\">");
  if (env.GOOGLE_SITE_VERIFICATION) metas.push("<meta name=\"google-site-verification\" content=\"" + esc(env.GOOGLE_SITE_VERIFICATION) + "\">");
  if (env.FACEBOOK_DOMAIN_VERIFICATION) metas.push("<meta name=\"facebook-domain-verification\" content=\"" + esc(env.FACEBOOK_DOMAIN_VERIFICATION) + "\">");
  return "<!doctype html><html lang=\"es\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" +
    "<title>" + esc(title) + "</title>" + metas.join("") +
    "<link rel=\"icon\" href=\"/icono.png\"><link rel=\"stylesheet\" href=\"/pages.css\"></head><body>";
}

function nav(): string {
  return "<header><a class=\"brand\" href=\"/\"><img src=\"/icono.png\" alt=\"\" width=\"36\" height=\"36\"> Publicador · Empresa Inteligente</a>" +
    "<nav><a href=\"/privacidad\">Privacidad / Privacy</a><a href=\"/terminos\">Términos / Terms</a><a href=\"/borrar-datos\">Borrar datos / Data deletion</a><a class=\"btn\" href=\"/app\">Entrar / Sign in</a></nav></header>";
}

function foot(cfg: Config): string {
  return "<footer><p>Empresa Inteligente · Colombia · <a href=\"mailto:" + esc(cfg.contactEmail) + "\">" + esc(cfg.contactEmail) + "</a></p>" +
    "<p><a href=\"/privacidad\">Política de privacidad / Privacy Policy</a> · <a href=\"/terminos\">Términos del servicio / Terms of Service</a> · <a href=\"/borrar-datos\">Eliminación de datos / Data deletion</a></p></footer></body></html>";
}

export function page(cfg: Config, title: string, body: string): string {
  return head(cfg, title) + nav() + "<main>" + body + "</main>" + foot(cfg);
}

const NETWORKS = "Facebook (páginas), Instagram, Threads, YouTube, TikTok, LinkedIn, Pinterest, Bluesky, Telegram, Discord, Mastodon, Slack, WordPress, DEV.to y Reddit";
const NETWORKS_EN = "Facebook (Pages), Instagram, Threads, YouTube, TikTok, LinkedIn, Pinterest, Bluesky, Telegram, Discord, Mastodon, Slack, WordPress, DEV.to and Reddit";

export function homePage(cfg: Config): string {
  return page(cfg, "Publicador · Empresa Inteligente", [
    "<section class=\"hero\"><h1>Publicador</h1><p class=\"lead\">Herramienta de <strong>Empresa Inteligente</strong> (Colombia) para <strong>publicar y programar</strong> contenido en las cuentas de redes sociales propias del negocio, desde un solo lugar.</p>",
    "<p class=\"lead en\" lang=\"en\">A tool by <strong>Empresa Inteligente</strong> (Colombia) to <strong>publish and schedule</strong> content on the business's own social media accounts, from one place.</p>",
    "<p><a class=\"btn\" href=\"/app\">Entrar al panel / Sign in</a></p></section>",
    "<section class=\"cols\"><div><h2>Qué hace</h2><ul>",
    "<li>Conectas tus cuentas con el inicio de sesión oficial de cada red (" + NETWORKS + ").</li>",
    "<li>Escribes una publicación (texto, imágenes o video), eliges en qué cuentas sale y la publicas al momento o la programas para una fecha y hora.</li>",
    "<li>Ves qué está programado, qué se publicó y si algo falló, con reintentos automáticos.</li>",
    "<li>Opcional: una clave API y un conector MCP permiten que asistentes como Claude Code o Grok creen y programen publicaciones en nombre del mismo usuario.</li></ul>",
    "<h2>Qué no hace</h2><ul><li>No lee mensajes privados, no sigue cuentas, no da \"me gusta\" ni comenta.</li><li>No vende ni comparte tus datos, y no muestra anuncios.</li><li>Solo publica lo que tú escribes o programas, en las cuentas que tú eliges.</li></ul></div>",
    "<div lang=\"en\"><h2>What it does</h2><ul>",
    "<li>You connect your accounts through each network's official login (" + NETWORKS_EN + ").</li>",
    "<li>You write a post (text, images or video), choose which accounts it goes to, and publish it now or schedule it for a date and time.</li>",
    "<li>You see what is scheduled, what was published and whether anything failed, with automatic retries.</li>",
    "<li>Optional: an API key and an MCP connector let assistants such as Claude Code or Grok create and schedule posts on behalf of the same user.</li></ul>",
    "<h2>What it does not do</h2><ul><li>It does not read private messages, follow accounts, like or comment.</li><li>It does not sell or share your data and shows no ads.</li><li>It only publishes what you write or schedule, to the accounts you choose.</li></ul></div></section>",
  ].join(""));
}

export function privacyPage(cfg: Config): string {
  const mail = "<a href=\"mailto:" + esc(cfg.contactEmail) + "\">" + esc(cfg.contactEmail) + "</a>";
  return page(cfg, "Política de privacidad / Privacy Policy · Publicador", [
    "<h1>Política de privacidad</h1><p class=\"muted\">Última actualización: " + UPDATED_ES + "</p>",
    "<p>Esta política explica cómo <strong>Empresa Inteligente</strong> (Colombia), responsable de la aplicación <strong>Publicador</strong> (" + esc(cfg.baseUrl) + "), trata los datos. Contacto: " + mail + ".</p>",
    "<h2>Datos que tratamos</h2><ul>",
    "<li><strong>Cuentas conectadas:</strong> cuando conectas una red social, recibimos de esa red los tokens de acceso y los datos básicos de la cuenta necesarios para publicar (identificador, nombre o usuario, y las páginas o canales que administras).</li>",
    "<li><strong>Contenido:</strong> los textos, imágenes y videos que escribes o subes para publicar, y la fecha programada.</li>",
    "<li><strong>Registros de publicación:</strong> estado de cada envío, enlace de la publicación creada y mensajes de error.</li>",
    "<li><strong>Acceso al panel:</strong> una cookie de sesión técnica. No usamos cookies de publicidad ni de analítica.</li></ul>",
    "<h2>Para qué los usamos</h2><p>Únicamente para publicar, en las cuentas que tú eliges, el contenido que tú creas o programas, y para mostrarte el resultado. No leemos mensajes privados, no analizamos a tus seguidores, no vendemos datos, no los usamos para publicidad y no los usamos para entrenar modelos de inteligencia artificial.</p>",
    "<h2>Con quién se comparten</h2><p>El contenido y los tokens solo se envían a la red social de destino que elegiste (por ejemplo Meta, Google/YouTube, TikTok, LinkedIn o Pinterest) mediante su API oficial. La aplicación está alojada en Render (Estados Unidos). No compartimos datos con nadie más.</p>",
    "<h2>Seguridad</h2><p>Los tokens de las redes se guardan cifrados (AES-256-GCM). Las claves API se guardan solo como hash. La conexión es siempre por HTTPS.</p>",
    "<h2>Conservación y eliminación</h2><p>Los tokens se conservan mientras la cuenta esté conectada. Al desconectar una cuenta en el panel (Cuentas → Desconectar) se borran de inmediato. También puedes pedir el borrado total escribiendo a " + mail + " o siguiendo <a href=\"/borrar-datos\">estas instrucciones</a>; respondemos en un máximo de 15 días hábiles. Puedes revocar el acceso en cualquier momento desde cada red: <a href=\"https://www.facebook.com/settings?tab=business_tools\">Facebook</a>, <a href=\"https://www.instagram.com/accounts/manage_access/\">Instagram</a>, <a href=\"https://myaccount.google.com/permissions\">Google</a>, TikTok (Ajustes → Seguridad → Apps y servicios), <a href=\"https://www.linkedin.com/psettings/permitted-services\">LinkedIn</a>, <a href=\"https://www.pinterest.com/settings/security\">Pinterest</a>.</p>",
    "<h2>Google y YouTube</h2><p>Publicador usa los Servicios de API de YouTube para subir los videos que tú eliges a tu canal. Al conectar YouTube aceptas los <a href=\"https://www.youtube.com/t/terms\">Términos del servicio de YouTube</a> y la <a href=\"https://policies.google.com/privacy\">Política de privacidad de Google</a>. El uso y la transferencia a cualquier otra aplicación de la información recibida de las API de Google se ajustará a la <a href=\"https://developers.google.com/terms/api-services-user-data-policy\">Política de datos de usuario de los servicios de API de Google</a>, incluidos los requisitos de uso limitado.</p>",
    "<h2>Tus derechos</h2><p>Conforme a la Ley 1581 de 2012 de Colombia y demás normas aplicables, puedes conocer, actualizar, rectificar y suprimir tus datos y revocar la autorización escribiendo a " + mail + ". La aplicación no está dirigida a menores de 18 años.</p>",
    "<hr><div lang=\"en\"><h1>Privacy Policy</h1><p class=\"muted\">Last updated: " + UPDATED_EN + "</p>",
    "<p>This policy explains how <strong>Empresa Inteligente</strong> (Colombia), the party responsible for the <strong>Publicador</strong> app (" + esc(cfg.baseUrl) + "), handles data. Contact: " + mail + ".</p>",
    "<h2>Data we process</h2><ul>",
    "<li><strong>Connected accounts:</strong> when you connect a social network, we receive from that network the access tokens and the basic account data needed to publish (identifier, name or username, and the pages or channels you manage).</li>",
    "<li><strong>Content:</strong> the text, images and videos you write or upload for publishing, and the scheduled time.</li>",
    "<li><strong>Publishing logs:</strong> the status of each delivery, the link to the created post and error messages.</li>",
    "<li><strong>Panel access:</strong> a technical session cookie. We use no advertising or analytics cookies.</li></ul>",
    "<h2>How we use it</h2><p>Only to publish, on the accounts you choose, the content you create or schedule, and to show you the result. We do not read private messages, analyze your followers, sell data, use it for advertising or use it to train AI models.</p>",
    "<h2>Sharing</h2><p>Content and tokens are only sent to the destination network you chose (for example Meta, Google/YouTube, TikTok, LinkedIn or Pinterest) through its official API. The app is hosted on Render (United States). We share data with no one else.</p>",
    "<h2>Security</h2><p>Network tokens are stored encrypted (AES-256-GCM). API keys are stored only as hashes. All connections use HTTPS.</p>",
    "<h2>Retention and deletion</h2><p>Tokens are kept while the account is connected. Disconnecting an account in the panel (Cuentas → Desconectar) deletes them immediately. You can also request full deletion by writing to " + mail + " or following <a href=\"/data-deletion\">these instructions</a>; we respond within 15 business days. You can revoke access at any time from each network: <a href=\"https://www.facebook.com/settings?tab=business_tools\">Facebook</a>, <a href=\"https://www.instagram.com/accounts/manage_access/\">Instagram</a>, <a href=\"https://myaccount.google.com/permissions\">Google</a>, TikTok (Settings → Security → Apps and services), <a href=\"https://www.linkedin.com/psettings/permitted-services\">LinkedIn</a>, <a href=\"https://www.pinterest.com/settings/security\">Pinterest</a>.</p>",
    "<h2>Google and YouTube</h2><p>Publicador uses the YouTube API Services to upload the videos you choose to your channel. By connecting YouTube you agree to the <a href=\"https://www.youtube.com/t/terms\">YouTube Terms of Service</a> and the <a href=\"https://policies.google.com/privacy\">Google Privacy Policy</a>. Publicador's use and transfer to any other app of information received from Google APIs will adhere to the <a href=\"https://developers.google.com/terms/api-services-user-data-policy\">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>",
    "<h2>Your rights</h2><p>Under Colombian Law 1581 of 2012 and other applicable law, you may access, update, correct and delete your data and revoke consent by writing to " + mail + ". The app is not directed to anyone under 18.</p></div>",
  ].join(""));
}

export function termsPage(cfg: Config): string {
  const mail = "<a href=\"mailto:" + esc(cfg.contactEmail) + "\">" + esc(cfg.contactEmail) + "</a>";
  return page(cfg, "Términos del servicio / Terms of Service · Publicador", [
    "<h1>Términos del servicio</h1><p class=\"muted\">Última actualización: " + UPDATED_ES + "</p>",
    "<p>Publicador (" + esc(cfg.baseUrl) + ") es una herramienta de <strong>Empresa Inteligente</strong> (Colombia) para publicar y programar contenido en cuentas de redes sociales. Al usarla aceptas estos términos.</p><ul>",
    "<li>Solo puedes conectar cuentas que te pertenecen o que estás autorizado a administrar.</li>",
    "<li>Eres responsable del contenido que publicas y de cumplir las normas de cada red (por ejemplo las Condiciones de Meta, los <a href=\"https://www.youtube.com/t/terms\">Términos de YouTube</a>, las Condiciones de TikTok, LinkedIn y Pinterest) y la ley aplicable.</li>",
    "<li>No se permite usar la herramienta para spam, contenido ilegal, suplantación ni para eludir límites de las plataformas.</li>",
    "<li>La herramienta se ofrece \"tal cual\". Las redes pueden cambiar sus API o rechazar una publicación; en ese caso verás el error y podrás reintentar. No garantizamos que una publicación salga en una hora exacta.</li>",
    "<li>Puedes dejar de usar el servicio y desconectar tus cuentas en cualquier momento; los datos se tratan según la <a href=\"/privacidad\">política de privacidad</a>.</li>",
    "<li>Podemos actualizar estos términos; la fecha de arriba indica la última versión. Se rigen por las leyes de Colombia. Contacto: " + mail + ".</li></ul>",
    "<hr><div lang=\"en\"><h1>Terms of Service</h1><p class=\"muted\">Last updated: " + UPDATED_EN + "</p>",
    "<p>Publicador (" + esc(cfg.baseUrl) + ") is a tool by <strong>Empresa Inteligente</strong> (Colombia) to publish and schedule content on social media accounts. By using it you accept these terms.</p><ul>",
    "<li>You may only connect accounts you own or are authorized to manage.</li>",
    "<li>You are responsible for the content you publish and for complying with each network's rules (for example Meta's Terms, the <a href=\"https://www.youtube.com/t/terms\">YouTube Terms of Service</a>, TikTok's, LinkedIn's and Pinterest's terms) and applicable law.</li>",
    "<li>You may not use the tool for spam, illegal content, impersonation or to circumvent platform limits.</li>",
    "<li>The tool is provided \"as is\". Networks may change their APIs or reject a post; in that case you will see the error and can retry. We do not guarantee a post goes out at an exact time.</li>",
    "<li>You can stop using the service and disconnect your accounts at any time; data is handled according to the <a href=\"/privacy\">Privacy Policy</a>.</li>",
    "<li>We may update these terms; the date above shows the latest version. They are governed by the laws of Colombia. Contact: " + mail + ".</li></ul></div>",
  ].join(""));
}

export function deletionPage(cfg: Config, status?: { code: string; deleted: number; created_at: any } | null, askedCode?: string): string {
  const mail = "<a href=\"mailto:" + esc(cfg.contactEmail) + "\">" + esc(cfg.contactEmail) + "</a>";
  let statusHtml = "";
  if (askedCode) {
    statusHtml = status
      ? "<div class=\"ok\"><strong>Solicitud " + esc(status.code) + ":</strong> completada. Se eliminaron " + status.deleted + " cuenta(s) conectada(s) y sus tokens. / <span lang=\"en\">Request completed: " + status.deleted + " connected account(s) and their tokens were deleted.</span></div>"
      : "<div class=\"warn\">No encontramos la solicitud " + esc(askedCode) + ". / <span lang=\"en\">Request not found.</span></div>";
  }
  return page(cfg, "Eliminación de datos / Data deletion · Publicador", [
    statusHtml,
    "<h1>Cómo eliminar tus datos</h1><ol>",
    "<li><strong>Desde el panel:</strong> entra a <a href=\"/app\">Publicador</a> → Cuentas → <em>Desconectar</em>. Los tokens de esa cuenta se borran de inmediato.</li>",
    "<li><strong>Desde Facebook o Instagram:</strong> quita la aplicación en <a href=\"https://www.facebook.com/settings?tab=business_tools\">Configuración → Integraciones comerciales</a> o en <a href=\"https://www.instagram.com/accounts/manage_access/\">Instagram → Apps y sitios web</a> y elige eliminar tus datos. Meta nos avisa automáticamente y borramos las cuentas conectadas de ese usuario; recibirás un código para consultar el estado en esta página.</li>",
    "<li><strong>Desde Google, TikTok, LinkedIn o Pinterest:</strong> revoca el acceso en los ajustes de seguridad de cada red y luego desconecta la cuenta en el panel o escríbenos.</li>",
    "<li><strong>Por correo:</strong> escribe a " + mail + " con el asunto \"Eliminar datos\" indicando la cuenta. Borramos tokens, contenido subido y registros en un máximo de 15 días hábiles.</li></ol>",
    "<hr><div lang=\"en\"><h1>How to delete your data</h1><ol>",
    "<li><strong>From the panel:</strong> sign in to <a href=\"/app\">Publicador</a> → Cuentas (Accounts) → <em>Desconectar</em> (Disconnect). That account's tokens are deleted immediately.</li>",
    "<li><strong>From Facebook or Instagram:</strong> remove the app in <a href=\"https://www.facebook.com/settings?tab=business_tools\">Settings → Business Integrations</a> or <a href=\"https://www.instagram.com/accounts/manage_access/\">Instagram → Apps and websites</a> and choose to delete your data. Meta notifies us automatically and we delete that user's connected accounts; you will receive a code to check the status on this page.</li>",
    "<li><strong>From Google, TikTok, LinkedIn or Pinterest:</strong> revoke access in each network's security settings, then disconnect the account in the panel or email us.</li>",
    "<li><strong>By email:</strong> write to " + mail + " with the subject \"Delete data\" naming the account. We delete tokens, uploaded content and logs within 15 business days.</li></ol></div>",
  ].join(""));
}
