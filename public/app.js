(function () {
  "use strict";
  var app = document.getElementById("app");
  var state = { view: "publicar", providers: [], accounts: [], filter: "programadas", composer: { text: "", accounts: [], media: [], mode: "ahora", when: "", tiktok: {}, editId: null }, newKey: null, postiz: null, calMonth: null, pubView: "lista", baseUrl: location.origin, role: "admin" };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(el, x); }); return; }
    el.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
  }
  function toast(msg) {
    var t = document.getElementById("toast");
    t.textContent = msg; t.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.add("hidden"); }, 4000);
  }
  async function api(method, url, body, raw) {
    var opts = { method: method, headers: {} , credentials: "same-origin" };
    if (raw) { opts.body = raw.data; opts.headers["content-type"] = raw.type || "application/octet-stream"; }
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers["content-type"] = "application/json"; }
    var res = await fetch(url, opts);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401 && url !== "/api/login") { renderLogin(); throw new Error("Sesión vencida"); }
    if (!res.ok) { var err = new Error((data && data.error) || ("Error " + res.status)); err.details = data && data.details; throw err; }
    return data;
  }
  var STATUS = { scheduled: "Programada", pending: "Pendiente", queued: "Programada en Postiz", publishing: "Publicando", published: "Publicada", partial: "Parcial", failed: "Con error", cancelled: "Cancelada", draft: "Borrador" };
  var LOGOS = {
    facebook: ["f", "#1877F2"], instagram: ["◎", "#E1306C"], threads: ["@", "#111"], tiktok: ["♪", "#111"], youtube: ["▶", "#FF0000"],
    linkedin: ["in", "#0A66C2"], "linkedin-page": ["in", "#0A66C2"], pinterest: ["P", "#E60023"], reddit: ["r/", "#FF4500"], bluesky: ["🦋", "#1185FE"],
    telegram: ["✈", "#229ED9"], discord: ["D", "#5865F2"], mastodon: ["M", "#6364FF"], slack: ["#", "#4A154B"], wordpress: ["W", "#21759B"],
    devto: ["DEV", "#111"], prueba: ["✓", "#19c37d"], gmb: ["G", "#4285F4"]
  };
  function logo(net, avatar, size) {
    var l = LOGOS[net] || [(net || "?").slice(0, 2).toUpperCase(), "#334"];
    var px = size || 44;
    var box = h("span", { class: "netlogo", style: "width:" + px + "px;height:" + px + "px;background:" + l[1] + ";font-size:" + Math.round(px * (l[0].length > 1 ? 0.32 : 0.5)) + "px" }, l[0]);
    if (avatar) {
      var img = h("img", { src: avatar, alt: "", class: "netlogo", style: "width:" + px + "px;height:" + px + "px", onerror: function () { img.replaceWith(box); } });
      return img;
    }
    return box;
  }
  function accNet(a) { return a.via === "postiz" ? a.network : a.provider; }
  function accNetName(a) { return a.via === "postiz" ? a.networkName : prov(a.provider).name; }
  function copyBtn(getText, label) {
    return h("button", { class: "btn sec small", type: "button", onclick: async function () {
      try { await navigator.clipboard.writeText(getText()); toast("Copiado"); } catch (e) { toast("No se pudo copiar; selecciona el texto y cópialo."); }
    } }, label || "Copiar");
  }
  function badge(s) { return h("span", { class: "badge b-" + s }, STATUS[s] || s); }
  function fmt(iso) {
    if (!iso) return "";
    return new Date(iso).toLocaleString("es-CO", { timeZone: "America/Bogota", dateStyle: "medium", timeStyle: "short" }) + " (hora Bogotá)";
  }

  // ---------- login ----------
  function renderLogin() {
    app.innerHTML = "";
    var pw = h("input", { type: "password", placeholder: "Contraseña", autofocus: true });
    var err = h("div");
    async function go(e) {
      e.preventDefault(); err.innerHTML = "";
      try { await api("POST", "/api/login", { password: pw.value }); location.hash = ""; boot(); }
      catch (x) { err.appendChild(h("div", { class: "errors" }, x.message)); }
    }
    app.appendChild(h("div", { class: "login card" },
      h("div", { class: "logo" }, "EI"),
      h("h1", null, "Publicador"),
      h("p", { class: "muted" }, "Empresa Inteligente · publica y programa en tus redes"),
      h("form", { onsubmit: go }, pw, h("div", { style: "height:12px" }), h("button", { class: "btn", type: "submit", style: "width:100%" }, "Entrar / Sign in"), err),
      h("p", { class: "muted", style: "margin-top:16px" }, h("a", { href: "/" }, "Inicio"), " · ", h("a", { href: "/privacidad" }, "Privacidad / Privacy"), " · ", h("a", { href: "/terminos" }, "Términos / Terms"), " · ", h("a", { href: "/borrar-datos" }, "Borrar datos"))));
  }

  // ---------- estructura ----------
  var VIEWS = [["publicar", "Publicar"], ["publicaciones", "Publicaciones"], ["cuentas", "Cuentas"], ["ia", "Conexión con IA"], ["ajustes", "Ajustes"], ["elegir-paginas", "Elegir páginas"]];
  function shell(content) {
    app.innerHTML = "";
    app.appendChild(h("header", null,
      h("div", { class: "logo" }, "EI"),
      h("div", { class: "brand" }, "Publicador", h("small", null, "Empresa Inteligente")),
      h("nav", null, navViews().map(function (v) { return h("button", { class: state.view === v[0] ? "active" : "", onclick: function () { go(v[0]); } }, v[1]); }))));
    app.appendChild(h("main", null, content, h("p", { class: "muted", style: "margin-top:30px;text-align:center" }, (state.role === "reviewer" ? "Sesión de revisor / Reviewer session · " : ""), h("a", { href: "/privacidad" }, "Privacidad / Privacy"), " · ", h("a", { href: "/terminos" }, "Términos / Terms"), " · ", h("a", { href: "/borrar-datos" }, "Borrar datos / Data deletion"))));
  }
  function views() { return state.role === "reviewer" ? VIEWS.filter(function (v) { return v[0] !== "ia"; }) : VIEWS; }
  function navViews() { return views().filter(function (v) { return v[0] !== "elegir-paginas"; }); }
  function go(view) { location.hash = view; }
  async function route() {
    var hash = location.hash.replace(/^#/, "");
    var parts = hash.split("?");
    if (parts[0] === "elegir-paginas") { state.view = "elegir-paginas"; try { await viewElegirPaginas(new URLSearchParams(parts[1] || "").get("sel")); } catch (e) { if (e.message !== "Sesión vencida") toast(e.message); } return; }
    state.view = views().some(function (v) { return v[0] === parts[0]; }) ? parts[0] : "publicar";
    if (parts[1]) {
      var q = new URLSearchParams(parts[1]);
      if (q.get("ok")) toast(q.get("ok"));
      if (q.get("error")) toast(q.get("error"));
      history.replaceState(null, "", "#" + state.view);
    }
    try {
      if (state.view === "publicar") await viewPublicar();
      else if (state.view === "publicaciones") await viewPublicaciones();
      else if (state.view === "cuentas") await viewCuentas();
      else if (state.view === "ia") await viewIA();
      else await viewAjustes();
    } catch (e) { if (e.message !== "Sesión vencida") toast(e.message); }
  }

  async function loadBase() {
    var r = await Promise.all([api("GET", "/api/providers"), api("GET", "/api/accounts")]);
    state.providers = r[0]; state.accounts = r[1];
  }
  function prov(id) { return state.providers.find(function (p) { return p.id === id; }) || { name: id, limits: {} }; }

  // ---------- publicar ----------
  async function viewPublicar() {
    await loadBase();
    var c = state.composer;
    c.accounts = c.accounts.filter(function (id) { return state.accounts.some(function (a) { return a.id === id; }); });
    var msg = h("div");
    var counter = h("div", { class: "counter" });
    var ta = h("textarea", { placeholder: "Escribe tu publicación…", value: c.text, oninput: function () { c.text = ta.value; updCounter(); } });
    function updCounter() {
      var n = Array.from(c.text).length;
      var limits = c.accounts.map(function (id) { var a = state.accounts.find(function (x) { return x.id === id; }); return a ? prov(a.provider).limits.maxChars : null; }).filter(Boolean);
      var min = limits.length ? Math.min.apply(null, limits) : null;
      counter.textContent = n + " caracteres" + (min ? " · límite más bajo de las redes elegidas: " + min : "");
      counter.style.color = min && n > min ? "var(--err)" : "";
    }
    updCounter();

    var accBox = h("div", { class: "chips" });
    function drawAccounts() {
      accBox.innerHTML = "";
      if (!state.accounts.length) accBox.appendChild(h("div", { class: "muted" }, "Aún no hay cuentas. ", h("a", { href: "#cuentas" }, "Conecta una"), "."));
      if (state.accounts.length > 1) accBox.appendChild(h("button", { class: "btn sec small", type: "button", onclick: function () {
        c.accounts = c.accounts.length === state.accounts.length ? [] : state.accounts.map(function (a) { return a.id; }); drawAccounts(); updCounter(); drawTikTok();
      } }, c.accounts.length === state.accounts.length ? "Quitar todas" : "Todas"));
      state.accounts.forEach(function (a) {
        var on = c.accounts.indexOf(a.id) >= 0;
        accBox.appendChild(h("div", { class: "chip" + (on ? " on" : ""), onclick: function () {
          if (on) c.accounts = c.accounts.filter(function (x) { return x !== a.id; }); else c.accounts.push(a.id);
          drawAccounts(); updCounter(); drawTikTok();
        } }, (on ? "✓ " : ""), logo(accNet(a), a.avatar, 24), accNetName(a) + " · " + a.name, a.via === "postiz" ? h("span", { class: "via" }, "Postiz") : null));
      });
    }
    drawAccounts();

    // Opciones que TikTok exige mostrar antes de publicar (Content Posting API).
    var tkBox = h("div");
    var tkCache = {};
    async function drawTikTok() {
      tkBox.innerHTML = "";
      var tkAcc = state.accounts.filter(function (a) { return a.provider === "tiktok" && c.accounts.indexOf(a.id) >= 0; });
      if (!tkAcc.length) return;
      var a = tkAcc[0];
      var o = c.tiktok;
      var card = h("div", { class: "card", style: "border-color:var(--cyan);margin-top:12px" }, h("strong", null, "TikTok"), h("div", { class: "muted" }, "Cargando datos de la cuenta…"));
      tkBox.appendChild(card);
      var info = tkCache[a.id];
      if (!info) { try { info = tkCache[a.id] = await api("GET", "/api/accounts/" + a.id + "/tiktok-creator"); } catch (e) { card.lastChild.textContent = "No se pudo leer la cuenta de TikTok: " + e.message; return; } }
      var labels = { PUBLIC_TO_EVERYONE: "Todos / Everyone", MUTUAL_FOLLOW_FRIENDS: "Amigos / Friends", FOLLOWER_OF_CREATOR: "Seguidores / Followers", SELF_ONLY: "Solo yo / Only me" };
      var sel = h("select", { onchange: function () { o.privacy_level = sel.value; drawTikTok(); } }, h("option", { value: "" }, "Elige quién puede verlo / Choose who can view"),
        (info.privacy_level_options || []).map(function (p) { return h("option", { value: p, selected: o.privacy_level === p ? true : null, disabled: o.brand_content && p === "SELF_ONLY" ? true : null }, labels[p] || p); }));
      function chk(key, label, disabled) {
        return h("label", { class: "row", style: "gap:6px;color:var(--text)" }, h("input", { type: "checkbox", style: "width:auto", checked: !!o[key], disabled: disabled ? true : null, onchange: function (e) { o[key] = e.target.checked; drawTikTok(); } }), label + (disabled ? " (desactivado en la cuenta)" : ""));
      }
      var commercial = h("label", { class: "row", style: "gap:6px;color:var(--text)" }, h("input", { type: "checkbox", style: "width:auto", checked: !!o.commercial, onchange: function (e) { o.commercial = e.target.checked; if (!o.commercial) { o.brand_organic = false; o.brand_content = false; } drawTikTok(); } }), "Divulgar contenido comercial / Disclose commercial content");
      var note = "Al publicar, aceptas la ";
      var legal = h("p", { class: "muted" }, note, h("a", { href: "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en", target: "_blank" }, "Confirmación de uso de música de TikTok"),
        o.brand_content ? [" y la ", h("a", { href: "https://www.tiktok.com/legal/page/global/bc-policy/en", target: "_blank" }, "Política de contenido de marca")] : null, ".");
      var label = o.brand_content ? "Se etiquetará como «Colaboración pagada» / Labeled as \"Paid partnership\"" : o.brand_organic ? "Se etiquetará como «Contenido promocional» / Labeled as \"Promotional content\"" : null;
      card.innerHTML = "";
      add(card, [h("strong", null, "TikTok · " + (info.creator_nickname || a.name)),
        info.max_video_post_duration_sec ? h("div", { class: "muted" }, "Duración máxima del video: " + info.max_video_post_duration_sec + " s") : null,
        h("label", null, "Privacidad (obligatoria)"), sel,
        h("label", null, "Permitir"), chk("allow_comment", "Comentarios / Comments", info.comment_disabled), chk("allow_duet", "Dúo / Duet", info.duet_disabled), chk("allow_stitch", "Stitch", info.stitch_disabled),
        h("label", null, "Contenido comercial"), commercial,
        o.commercial ? [chk("brand_organic", "Tu marca / Your brand"), chk("brand_content", "Contenido de marca / Branded content")] : null,
        o.commercial && !o.brand_organic && !o.brand_content ? h("div", { class: "errors" }, "Elige al menos una opción de contenido comercial.") : null,
        label ? h("div", { class: "muted" }, label) : null, legal]);
    }
    drawTikTok();

    var mediaBox = h("div", { class: "chips" });
    function drawMedia() {
      mediaBox.innerHTML = "";
      c.media.forEach(function (m, i) {
        mediaBox.appendChild(h("div", { class: "chip" }, m.type === "image" ? h("img", { src: m.url, alt: "" }) : "🎬", (m.filename || m.url).slice(-40),
          h("span", { class: "x", title: "Quitar", onclick: function () { c.media.splice(i, 1); drawMedia(); } }, "✕")));
      });
    }
    drawMedia();
    var file = h("input", { type: "file", accept: "image/*,video/*", multiple: true, style: "display:none", onchange: async function () {
      for (var i = 0; i < file.files.length; i++) {
        var f = file.files[i];
        toast("Subiendo " + f.name + "…");
        try {
          var m = await api("POST", "/api/media?filename=" + encodeURIComponent(f.name), undefined, { data: f, type: f.type || "application/octet-stream" });
          c.media.push({ mediaId: m.id, url: m.url, type: m.type, filename: m.filename });
        } catch (e) { toast(e.message); }
      }
      file.value = ""; drawMedia(); toast("Listo");
    } });
    var urlIn = h("input", { placeholder: "o pega la URL pública de una imagen o video" });
    function addUrl() {
      var u = urlIn.value.trim(); if (!u) return;
      c.media.push({ url: u, type: /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u) ? "video" : "image", filename: u });
      urlIn.value = ""; drawMedia();
    }

    var when = h("input", { type: "datetime-local", value: c.when, onchange: function () { c.when = when.value; } });
    var whenWrap = h("div", { class: c.mode === "programar" ? "" : "hidden" }, h("label", null, "Fecha y hora (hora de Bogotá)"), when);
    function modeBtn(mode, label) {
      return h("button", { class: "btn small " + (c.mode === mode ? "" : "sec"), type: "button", onclick: function () { c.mode = mode; viewPublicar(); } }, label);
    }
    var editing = !!c.editId;
    var send = h("button", { class: "btn", onclick: async function () {
      msg.innerHTML = "";
      var tkSel = state.accounts.some(function (a) { return a.provider === "tiktok" && c.accounts.indexOf(a.id) >= 0; });
      if (tkSel && !c.tiktok.privacy_level) { msg.appendChild(h("div", { class: "errors" }, "TikTok: elige quién puede ver el video.")); return; }
      if (tkSel && c.tiktok.commercial && !c.tiktok.brand_organic && !c.tiktok.brand_content) { msg.appendChild(h("div", { class: "errors" }, "TikTok: elige una opción de contenido comercial.")); return; }
      if (c.mode === "programar" && !c.when) { msg.appendChild(h("div", { class: "errors" }, "Elige la fecha y la hora.")); return; }
      send.disabled = true; send.textContent = editing ? "Guardando…" : c.mode === "ahora" ? "Publicando…" : "Programando…";
      try {
        var body = {
          text: c.text, accountIds: c.accounts,
          media: c.media.map(function (m) { return m.mediaId ? { mediaId: m.mediaId } : { url: m.url, type: m.type }; }),
          scheduledAt: c.mode === "programar" ? c.when : null,
          options: tkSel ? { tiktok: { privacy_level: c.tiktok.privacy_level, allow_comment: !!c.tiktok.allow_comment, allow_duet: !!c.tiktok.allow_duet, allow_stitch: !!c.tiktok.allow_stitch, brand_organic: !!c.tiktok.brand_organic, brand_content: !!c.tiktok.brand_content } } : {},
        };
        var p = editing ? await api("PATCH", "/api/posts/" + c.editId, body) : await api("POST", "/api/posts", body);
        state.composer = { text: "", accounts: c.accounts, media: [], mode: "ahora", when: "", tiktok: {} };
        toast(p.status === "scheduled" ? "Programada para " + fmt(p.scheduled_at) : "Estado: " + (STATUS[p.status] || p.status));
        state.filter = p.status === "scheduled" ? "programadas" : "todas";
        go("publicaciones");
      } catch (e) {
        msg.appendChild(h("div", { class: "errors" }, e.message, e.details ? h("ul", null, e.details.map(function (d) { return h("li", null, d); })) : null));
      } finally { send.disabled = false; send.textContent = editing ? "Guardar cambios" : c.mode === "ahora" ? "Publicar ahora" : "Programar"; }
    } }, editing ? "Guardar cambios" : c.mode === "ahora" ? "Publicar ahora" : "Programar");

    shell([
      h("div", { class: "row" }, h("h1", { style: "flex:1" }, editing ? "Editar publicación" : "Nueva publicación"),
        editing ? h("button", { class: "btn sec small", onclick: function () { state.composer = { text: "", accounts: [], media: [], mode: "ahora", when: "", tiktok: {}, editId: null }; go("publicaciones"); } }, "Cancelar edición") : null),
      h("div", { class: "card" },
        h("label", null, "Texto"), ta, counter,
        h("label", null, "Imágenes o videos"),
        h("div", { class: "row" }, h("button", { class: "btn sec small", type: "button", onclick: function () { file.click(); } }, "Subir archivo"), file),
        h("div", { class: "row", style: "margin-top:8px" }, h("div", { style: "flex:1;min-width:220px" }, urlIn), h("button", { class: "btn sec small", type: "button", onclick: addUrl }, "Agregar URL")),
        mediaBox,
        h("label", null, "Publicar en"), accBox, tkBox,
        h("label", null, "¿Cuándo?"), h("div", { class: "row" }, modeBtn("ahora", "Ahora"), modeBtn("programar", "Programar")), whenWrap,
        h("div", { style: "margin-top:16px" }, send), msg),
    ]);
  }

  // ---------- publicaciones ----------
  var FILTERS = [["programadas", "Programadas", "scheduled,publishing"], ["publicadas", "Publicadas", "published,partial"], ["errores", "Con errores", "failed,partial"], ["canceladas", "Canceladas", "cancelled"], ["todas", "Todas", ""]];
  function bogotaParts(iso) {
    var d = new Date(new Date(iso).getTime() - 5 * 3600 * 1000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), hm: d.toISOString().slice(11, 16), local: d.toISOString().slice(0, 16) };
  }
  function calendarView(posts) {
    if (!state.calMonth) { var n = bogotaParts(new Date().toISOString()); state.calMonth = { y: n.y, m: n.m }; }
    var cm = state.calMonth;
    var byDay = {};
    posts.forEach(function (p) { var b = bogotaParts(p.scheduled_at); if (b.y === cm.y && b.m === cm.m) (byDay[b.day] = byDay[b.day] || []).push({ p: p, hm: b.hm }); });
    var first = new Date(Date.UTC(cm.y, cm.m, 1));
    var offset = (first.getUTCDay() + 6) % 7; // lunes primero
    var days = new Date(Date.UTC(cm.y, cm.m + 1, 0)).getUTCDate();
    var today = bogotaParts(new Date().toISOString());
    var cells = [];
    ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].forEach(function (d) { cells.push(h("div", { class: "cal-h" }, d)); });
    for (var i = 0; i < offset; i++) cells.push(h("div", { class: "cal-d empty" }));
    var detail = h("div");
    function showDay(day) {
      detail.innerHTML = "";
      var items = byDay[day] || [];
      detail.appendChild(h("h2", null, day + " de " + monthName(cm.m)));
      if (!items.length) detail.appendChild(h("div", { class: "card muted" }, "No hay publicaciones este día."));
      items.forEach(function (x) { detail.appendChild(postCard(x.p)); });
    }
    for (var d = 1; d <= days; d++) (function (d) {
      var items = byDay[d] || [];
      var isToday = today.y === cm.y && today.m === cm.m && today.day === d;
      cells.push(h("div", { class: "cal-d" + (isToday ? " today" : ""), onclick: function () { showDay(d); detail.scrollIntoView({ behavior: "smooth", block: "nearest" }); } },
        h("div", { class: "cal-n" }, String(d)),
        h("div", { class: "cal-dots" }, items.slice(0, 4).map(function (x) { return h("span", { class: "dot b-" + x.p.status, title: x.hm + " · " + (STATUS[x.p.status] || x.p.status) }); })),
        items.length > 4 ? h("div", { class: "muted", style: "font-size:10px" }, "+" + (items.length - 4)) : null));
    })(d);
    function move(delta) { var m = cm.m + delta; state.calMonth = { y: cm.y + Math.floor(m / 12), m: ((m % 12) + 12) % 12 }; route(); }
    return [h("div", { class: "card" },
      h("div", { class: "row" }, h("button", { class: "btn sec small", onclick: function () { move(-1); } }, "‹"),
        h("strong", { style: "flex:1;text-align:center" }, monthName(cm.m) + " " + cm.y),
        h("button", { class: "btn sec small", onclick: function () { move(1); } }, "›")),
      h("div", { class: "cal" }, cells),
      h("div", { class: "muted", style: "margin-top:8px" }, "Toca un día para ver sus publicaciones. Horas de Bogotá.")), detail];
  }
  function monthName(m) { return ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"][m]; }
  async function viewPublicaciones() {
    var f = FILTERS.find(function (x) { return x[0] === state.filter; }) || FILTERS[0];
    var cal = state.pubView === "calendario";
    var posts = await api("GET", "/api/posts?limit=" + (cal ? 200 : 100) + (!cal && f[2] ? "&status=" + f[2] : ""));
    var list = cal ? calendarView(posts) : posts.length ? posts.map(postCard) : [h("div", { class: "card muted" }, "No hay publicaciones aquí.")];
    shell([
      h("div", { class: "row" }, h("h1", { style: "flex:1" }, "Publicaciones"),
        h("button", { class: "btn small", onclick: function () { state.composer = { text: "", accounts: [], media: [], mode: "programar", when: "", tiktok: {}, editId: null }; go("publicar"); } }, "+ Nueva"),
        h("button", { class: "btn sec small", onclick: route }, "Actualizar")),
      h("div", { class: "tabs" },
        h("button", { class: !cal ? "active" : "", onclick: function () { state.pubView = "lista"; route(); } }, "Lista"),
        h("button", { class: cal ? "active" : "", onclick: function () { state.pubView = "calendario"; route(); } }, "Calendario")),
      cal ? null : h("div", { class: "tabs" }, FILTERS.map(function (x) { return h("button", { class: x[0] === state.filter ? "active" : "", onclick: function () { state.filter = x[0]; route(); } }, x[1]); })),
      list,
    ]);
  }
  function postCard(p) {
    var hasPending = p.targets.some(function (t) { return t.status === "pending" || (t.via === "postiz" && (t.status === "queued" || t.status === "publishing")); });
    var hasFailed = p.targets.some(function (t) { return t.status === "failed"; });
    var canEdit = !p.targets.some(function (t) { return t.status === "published" || (t.status === "publishing" && t.via !== "postiz"); }) && p.targets.some(function (t) { return ["pending", "queued", "publishing", "failed"].indexOf(t.status) >= 0; });
    async function act(method, url, okMsg) {
      try { await api(method, url); toast(okMsg); route(); } catch (e) { toast(e.message); }
    }
    return h("div", { class: "card" },
      h("div", { class: "row" }, badge(p.status), h("span", { class: "muted" }, fmt(p.scheduled_at)), h("span", { class: "muted" }, "· origen: " + p.source), h("span", { style: "flex:1" }),
        canEdit ? h("button", { class: "btn sec small", onclick: function () {
          var b = bogotaParts(p.scheduled_at);
          var future = new Date(p.scheduled_at).getTime() > Date.now() + 60000;
          state.composer = { text: p.text, accounts: p.targets.map(function (t) { return t.account_id; }), media: p.media.map(function (m) { return { url: m.url, type: m.type, filename: m.filename }; }), mode: future ? "programar" : "ahora", when: future ? b.local : "", tiktok: (p.options && p.options.tiktok) || {}, editId: p.id };
          go("publicar");
        } }, "Editar") : null,
        hasPending ? h("button", { class: "btn sec small", onclick: function () { if (confirm("¿Cancelar los envíos pendientes?")) act("POST", "/api/posts/" + p.id + "/cancel", "Cancelada"); } }, "Cancelar") : null,
        hasFailed ? h("button", { class: "btn sec small", onclick: function () { act("POST", "/api/posts/" + p.id + "/retry", "Reintentando"); } }, "Reintentar") : null,
        h("button", { class: "btn danger small", onclick: function () { if (confirm("¿Borrar este registro? (no borra lo ya publicado en las redes)")) act("DELETE", "/api/posts/" + p.id, "Borrada"); } }, "Borrar")),
      p.text ? h("div", { class: "post-text" }, p.text.length > 400 ? p.text.slice(0, 400) + "…" : p.text) : null,
      p.media.length ? h("div", { class: "chips" }, p.media.map(function (m) { return h("a", { class: "chip", href: m.url, target: "_blank" }, m.type === "image" ? h("img", { src: m.url, alt: "" }) : "🎬", m.type === "image" ? "imagen" : "video"); })) : null,
      p.targets.map(function (t) {
        return h("div", { class: "target" }, badge(t.status), h("strong", null, t.via === "postiz" ? "Vía Postiz" : prov(t.provider).name), h("span", null, t.account_name),
          t.url ? h("a", { href: t.url, target: "_blank" }, "Ver publicación") : null,
          t.attempts ? h("span", { class: "muted" }, "intentos: " + t.attempts) : null,
          t.next_attempt_at && t.status === "pending" && t.attempts ? h("span", { class: "muted" }, "próximo intento: " + fmt(t.next_attempt_at)) : null,
          t.error ? h("div", { class: "err" }, t.error) : null);
      }));
  }

  // ---------- cuentas ----------
  var POSTIZ_NETS = [["facebook", "Facebook"], ["instagram", "Instagram"], ["threads", "Threads"], ["tiktok", "TikTok"], ["youtube", "YouTube"], ["linkedin", "LinkedIn"], ["linkedin-page", "LinkedIn (página)"], ["pinterest", "Pinterest"], ["reddit", "Reddit"], ["gmb", "Google Mi Negocio"]];
  var DIRECT_NETS = [["bluesky", "Bluesky"], ["telegram", "Telegram"], ["discord", "Discord"], ["mastodon", "Mastodon"], ["slack", "Slack"], ["wordpress", "WordPress"], ["devto", "DEV.to"]];
  async function loadPostiz() { try { state.postiz = await api("GET", "/api/postiz/status"); } catch (e) { state.postiz = { configurado: false }; } }
  async function syncPostiz(btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Sincronizando…"; }
    try { var r = await api("POST", "/api/postiz/sync"); toast("Postiz: " + r.agregadas + " nuevas, " + r.actualizadas + " actualizadas, " + r.quitadas + " quitadas"); route(); }
    catch (e) { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = "Sincronizar desde Postiz"; } }
  }
  async function connectViaPostiz(net, name, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Abriendo…"; }
    try {
      var r = await api("POST", "/api/postiz/connect", { network: net });
      toast("Te llevamos a iniciar sesión en " + name + "…");
      location.href = r.url;
    } catch (e) {
      toast(e.message + " Puedes conectar la red en Postiz y luego sincronizar.");
      if (btn) { btn.disabled = false; btn.textContent = "Conectar"; }
    }
  }
  async function viewCuentas() {
    await loadBase();
    await loadPostiz();
    var pz = state.postiz || {};
    var selected = null;
    var detail = h("div");
    var form = h("div");
    function tile(net, name, kind) {
      var mine = state.accounts.filter(function (a) { return accNet(a) === net; });
      var el = h("button", { class: "nettile", type: "button", onclick: function () { selected = { net: net, name: name, kind: kind }; drawDetail(); } },
        logo(net, null, 46), h("div", { class: "netname" }, name),
        mine.length ? h("div", { class: "netcount" }, "✓ " + mine.length + (mine.length > 1 ? " conectadas" : " conectada")) : h("div", { class: "muted", style: "font-size:12px" }, "Sin conectar"));
      return el;
    }
    function drawDetail() {
      detail.innerHTML = "";
      if (!selected) return;
      var s = selected;
      var body;
      if (s.kind === "postiz") {
        body = pz.configurado
          ? [h("p", { class: "muted" }, "Pulsa «Conectar», inicia sesión en " + s.name + " y acepta. Volverás aquí y la cuenta aparecerá sola."),
             h("button", { class: "btn", onclick: function (e) { connectViaPostiz(s.net, s.name, e.target); } }, "Conectar " + s.name)]
          : [h("p", { class: "muted" }, "Postiz no está configurado en el servidor.")];
        var nativeP = state.providers.find(function (x) { return x.id === s.net; });
        if (s.net === "facebook" && nativeP && nativeP.kind === "oauth" && nativeP.configured) {
          body = body.concat([h("p", { class: "muted", style: "margin-top:10px" }, "O inicia sesión con Facebook directamente: después podrás elegir qué páginas y cuentas de Instagram agregar."),
            h("a", { class: "btn sec", href: "/oauth/start/facebook", style: "text-decoration:none" }, "Iniciar sesión con Facebook")]);
        }
      } else {
        var p = prov(s.net);
        body = [
          h("p", { class: "muted" }, "Puedes conectarla iniciando sesión a través de Postiz, o con tu propia conexión directa."),
          pz.configurado ? h("button", { class: "btn", onclick: function (e) { connectViaPostiz(s.net, s.name, e.target); } }, "Conectar con inicio de sesión") : null,
          h("details", { style: "margin-top:10px" }, h("summary", { class: "muted" }, "Conexión directa (avanzado)"),
            h("p", { class: "muted" }, p.help),
            h("button", { class: "btn sec small", onclick: function () { showForm(p); } }, "Usar conexión directa")),
        ];
      }
      detail.appendChild(h("div", { class: "card", style: "border-color:var(--cyan)" },
        h("div", { class: "row" }, logo(s.net, null, 40), h("h2", { style: "margin:0;flex:1" }, s.name), h("button", { class: "btn sec small", onclick: function () { selected = null; drawDetail(); } }, "Cerrar")),
        body));
      detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    function showForm(p) {
      form.innerHTML = "";
      var inputs = {};
      var err = h("div");
      form.appendChild(h("div", { class: "card", style: "border-color:var(--cyan)" },
        h("h2", { style: "margin-top:0" }, "Conexión directa: " + p.name), h("p", { class: "muted" }, p.help),
        p.fields.map(function (f) { inputs[f.key] = h("input", { type: f.type === "password" ? "password" : "text", placeholder: f.placeholder || "" }); return [h("label", null, f.label), inputs[f.key]]; }),
        h("div", { class: "row", style: "margin-top:14px" },
          h("button", { class: "btn", onclick: async function (e) {
            err.innerHTML = ""; var b = e.target; b.disabled = true;
            var values = {}; Object.keys(inputs).forEach(function (k) { values[k] = inputs[k].value.trim(); });
            try { var a = await api("POST", "/api/accounts", { provider: p.id, values: values }); toast("Conectada: " + a.name); route(); }
            catch (x) { err.appendChild(h("div", { class: "errors" }, x.message)); b.disabled = false; }
          } }, "Guardar y probar"),
          h("button", { class: "btn sec", onclick: function () { form.innerHTML = ""; } }, "Cancelar")), err));
      form.scrollIntoView({ behavior: "smooth" });
    }
    var connected = state.accounts.map(function (a) {
      var p = prov(a.provider);
      var settingsForm = null;
      var fields = (p.settingsFields || []).slice();
      if (a.via === "postiz" && a.network === "pinterest") fields.push({ key: "board", label: "Id del tablero de Pinterest" });
      if (a.via === "postiz" && (a.network === "discord" || a.network === "slack")) fields.push({ key: "channel", label: "Id del canal" });
      if (a.via === "postiz" && a.network === "reddit") fields.push({ key: "subreddit", label: "Subreddit por defecto" });
      if (fields.length) {
        var inputs = {};
        settingsForm = h("div", { class: "row", style: "margin-top:8px" }, fields.map(function (f) {
          inputs[f.key] = h("input", { placeholder: f.label, value: (a.settings && a.settings[f.key]) || "" });
          return h("div", { style: "flex:1;min-width:180px" }, h("label", null, f.label), inputs[f.key]);
        }), h("button", { class: "btn sec small", style: "align-self:flex-end", onclick: async function () {
          var st = {}; Object.keys(inputs).forEach(function (k) { st[k] = inputs[k].value.trim(); });
          try { await api("PATCH", "/api/accounts/" + a.id, { settings: st }); toast("Guardado"); } catch (e) { toast(e.message); }
        } }, "Guardar"));
      }
      return h("div", { class: "card" }, h("div", { class: "row" }, logo(accNet(a), a.avatar, 36), h("strong", null, accNetName(a)), h("span", null, a.name),
        a.via === "postiz" ? h("span", { class: "via" }, "vía Postiz") : null,
        a.disabled ? h("span", { class: "badge b-failed" }, "desactivada en Postiz") : null,
        h("span", { class: "muted" }, a.handle || ""), h("span", { style: "flex:1" }),
        a.via === "postiz"
          ? h("a", { class: "btn sec small", href: "https://platform.postiz.com", target: "_blank", rel: "noopener", style: "text-decoration:none" }, "Administrar en Postiz")
          : h("button", { class: "btn danger small", onclick: async function () { if (!confirm("¿Desconectar " + a.name + "?")) return; await api("DELETE", "/api/accounts/" + a.id); toast("Desconectada"); route(); } }, "Desconectar")), settingsForm);
    });
    var other = state.providers.filter(function (p) { return p.id === "prueba" && state.role !== "reviewer"; });
    shell([
      h("h1", null, "Cuentas"),
      h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, "Conecta tus redes"),
        h("p", { class: "muted" }, "Toca una red y luego «Conectar». Solo tienes que iniciar sesión en la red y aceptar; no necesitas claves ni configuraciones."),
        h("div", { class: "netgrid" }, POSTIZ_NETS.map(function (n) { return tile(n[0], n[1], "postiz"); }), DIRECT_NETS.map(function (n) { return tile(n[0], n[1], "direct"); })),
        detail),
      h("div", { class: "card" },
        h("div", { class: "row" }, h("h2", { style: "margin:0;flex:1" }, "Redes conectadas en Postiz"),
          h("button", { class: "btn small", onclick: function (e) { syncPostiz(e.target); } }, "Sincronizar desde Postiz"),
          h("a", { class: "btn sec small", href: "https://platform.postiz.com", target: "_blank", rel: "noopener", style: "text-decoration:none", onclick: function () { awaitingPostiz = true; } }, "Abrir Postiz")),
        h("p", { class: "muted" }, "Las redes que conectas con los botones de arriba quedan en tu cuenta de Postiz, que ya tiene los permisos aprobados de cada red. El publicador las trae solo y publica a través de Postiz. Si conectas o quitas una red directamente en Postiz, pulsa «Sincronizar desde Postiz»."),
        pz.ultima_sincronizacion ? h("p", { class: "muted" }, "Última sincronización: " + fmt(pz.ultima_sincronizacion)) : null,
        pz.ultimo_error ? h("div", { class: "errors" }, "Postiz: " + pz.ultimo_error) : null),
      h("h2", null, "Cuentas conectadas"),
      connected.length ? connected : h("div", { class: "card muted" }, "Todavía no hay cuentas conectadas."),
      form,
      other.length ? h("details", null, h("summary", { class: "muted" }, "Cuenta de prueba (simulada)"), other.map(function (p) { return h("button", { class: "btn sec small", onclick: function () { showForm(p); } }, "Agregar cuenta de prueba"); })) : null,
    ]);
  }

  // ---------- elegir páginas de Facebook ----------
  async function viewElegirPaginas(sel) {
    if (!sel) { go("cuentas"); return; }
    var d;
    try { d = await api("GET", "/api/meta/pages/" + encodeURIComponent(sel)); }
    catch (e) { shell([h("h1", null, "Elige tus páginas"), h("div", { class: "errors" }, e.message), h("a", { href: "#cuentas" }, "Volver a Cuentas")]); return; }
    var pickFb = {}, pickIg = {};
    var err = h("div");
    function row(onchange, pic, net, title, sub, disabled) {
      var cb = h("input", { type: "checkbox", style: "width:auto;flex:none", disabled: disabled ? true : null, onchange: function (e) { onchange(e.target.checked); } });
      return h("label", { class: "pagerow" + (disabled ? " off" : "") }, cb, pic ? h("img", { src: pic, alt: "", class: "netlogo", style: "width:38px;height:38px;border-radius:50%" }) : logo(net, null, 38),
        h("div", { style: "flex:1;min-width:0" }, h("div", { style: "font-weight:600" }, title), sub ? h("div", { class: "muted" }, sub) : null));
    }
    var list = d.pages.map(function (p) {
      return h("div", { class: "card", style: "padding:12px" },
        row(function (v) { pickFb[p.id] = v; }, p.picture, "facebook", p.name, "Página de Facebook" + (p.username ? " · @" + p.username : "") + (p.business ? " · portafolio " + p.business : "") + (p.ya_conectada ? " · ya conectada" : "") + (p.sin_token ? " · sin permiso para publicar" : ""), p.sin_token),
        p.instagram ? row(function (v) { pickIg[p.instagram.id] = v; }, p.instagram.picture, "instagram", "@" + (p.instagram.username || p.instagram.id), "Instagram vinculado a " + p.name + (p.instagram.ya_conectada ? " · ya conectada" : ""), p.sin_token) : null);
    });
    function chosen(o) { return Object.keys(o).filter(function (k) { return o[k]; }); }
    var save = h("button", { class: "btn", onclick: async function () {
      err.innerHTML = "";
      var fb = chosen(pickFb), ig = chosen(pickIg);
      if (!fb.length && !ig.length) { err.appendChild(h("div", { class: "errors" }, "Marca al menos una página o cuenta de Instagram.")); return; }
      save.disabled = true;
      try {
        var r = await api("POST", "/api/meta/pages/" + encodeURIComponent(sel), { facebook: fb, instagram: ig });
        var names = r.facebook.map(function (n) { return "Facebook: " + n; }).concat(r.instagram.map(function (n) { return "Instagram: " + n; }));
        location.hash = "cuentas?ok=" + encodeURIComponent("Agregadas: " + names.join(", ") + (r.sin_token.length ? ". Sin permiso: " + r.sin_token.join(", ") : ""));
      } catch (e) { err.appendChild(h("div", { class: "errors" }, e.message)); save.disabled = false; }
    } }, "Agregar seleccionadas");
    shell([
      h("h1", null, "Elige tus páginas"),
      h("p", { class: "muted" }, "Estas son las páginas de Facebook que administras" + (d.pages.some(function (p) { return p.instagram; }) ? " y las cuentas de Instagram vinculadas" : "") + ". Marca las que quieres usar para publicar."),
      h("div", { class: "row", style: "margin-bottom:10px" }, h("button", { class: "btn sec small", type: "button", onclick: function () {
        d.pages.forEach(function (p) { if (!p.sin_token) { pickFb[p.id] = true; if (p.instagram) pickIg[p.instagram.id] = true; } });
        document.querySelectorAll(".pagerow input:not(:disabled)").forEach(function (c) { c.checked = true; });
      } }, "Marcar todas")),
      (d.notes || []).length ? h("details", { class: "muted" }, h("summary", null, "Avisos"), d.notes.map(function (n) { return h("div", null, n); })) : null,
      list,
      h("div", { class: "row" }, save, h("a", { class: "btn sec", href: "#cuentas", style: "text-decoration:none" }, "Cancelar")),
      err,
    ]);
  }

  // ---------- conectar IA ----------
  async function viewIA() {
    var keys = await api("GET", "/api/keys");
    var mcpUrl = state.baseUrl + "/mcp";
    var claudeCmd = 'claude mcp add --transport http publicador ' + mcpUrl + ' --header "Authorization: Bearer TU_CLAVE"';
    var newKeyBox = null;
    if (state.newKey) {
      var k = state.newKey; state.newKey = null;
      var shown = false;
      var val = h("code", { class: "keyval" }, "pk_••••••••••••••••••••••••");
      var rev = h("button", { class: "btn sec small", type: "button", onclick: function () { shown = !shown; val.textContent = shown ? k : "pk_••••••••••••••••••••••••"; rev.textContent = shown ? "Ocultar" : "Mostrar"; } }, "Mostrar");
      newKeyBox = h("div", { class: "okbox" }, h("div", null, "Tu clave nueva (solo se muestra al crearla):"), h("div", { class: "row", style: "margin-top:6px" }, val, rev, copyBtn(function () { return k; }, "Copiar clave")));
    }
    var nameIn = h("input", { placeholder: "Nombre de la clave (p. ej. Claude Code)" });
    shell([
      h("h1", null, "Conexión con IA"),
      h("div", { class: "card" },
        h("p", null, "Conecta Claude, Grok, Manus u otra IA para que publique y programe por ti. Solo necesitas esta dirección y una clave del publicador."),
        h("label", null, "Dirección del servidor MCP"),
        h("div", { class: "row" }, h("code", { class: "keyval", style: "flex:1" }, mcpUrl), copyBtn(function () { return mcpUrl; })),
        h("label", null, "Autenticación"),
        h("div", { class: "row" }, h("code", { class: "keyval", style: "flex:1" }, "Authorization: Bearer TU_CLAVE"), copyBtn(function () { return "Authorization: Bearer TU_CLAVE"; })),
        h("label", null, "Claude Code (pega esto en la terminal, cambiando TU_CLAVE por tu clave):"),
        h("div", { class: "row" }, h("pre", { style: "flex:1;margin:0" }, claudeCmd), copyBtn(function () { return claudeCmd; })),
        h("label", null, "Grok y otras IA con conectores MCP remotos:"),
        h("p", { class: "muted" }, "Agrega un conector MCP personalizado con la dirección de arriba y el encabezado Authorization: Bearer TU_CLAVE. Si solo acepta una URL, usa ", h("code", null, mcpUrl + "?api_key=TU_CLAVE"), "."),
        h("p", { class: "muted" }, "Herramientas: list_accounts, sync_postiz, create_post, list_posts, get_post, cancel_post, upload_media.")),
      h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, "Claves del publicador"),
        h("p", { class: "muted" }, "Esta clave solo sirve para conectar IA externas. Por seguridad no se puede volver a ver después de crearla; si la pierdes, crea otra y revoca la anterior."),
        keys.length ? keys.map(function (k) {
          return h("div", { class: "target" }, h("strong", null, k.name), h("span", { class: "muted" }, k.prefix + "…"), h("span", { class: "muted" }, "creada " + fmt(k.created_at)), h("span", { class: "muted" }, k.last_used_at ? "último uso " + fmt(k.last_used_at) : "sin uso"), h("span", { style: "flex:1" }),
            h("button", { class: "btn danger small", onclick: async function () { if (!confirm("¿Revocar esta clave?")) return; await api("DELETE", "/api/keys/" + k.id); route(); } }, "Revocar"));
        }) : h("div", { class: "muted" }, "No hay claves."),
        h("div", { class: "row", style: "margin-top:12px" }, h("div", { style: "flex:1;min-width:220px" }, nameIn), h("button", { class: "btn", onclick: async function () {
          var k = await api("POST", "/api/keys", { name: nameIn.value.trim() || "Clave" }); state.newKey = k.key; route();
        } }, "Crear clave")), newKeyBox),
      h("details", { class: "card" },
        h("summary", { class: "muted" }, "API REST (avanzado)"),
        h("pre", null, "curl -H \"Authorization: Bearer TU_CLAVE\" " + state.baseUrl + "/api/accounts\n\ncurl -X POST " + state.baseUrl + "/api/posts \\\n  -H \"Authorization: Bearer TU_CLAVE\" -H \"Content-Type: application/json\" \\\n  -d '{\"text\":\"Hola\",\"accountIds\":[\"acc_...\"],\"mediaUrls\":[\"https://.../foto.jpg\"],\"scheduledAt\":\"2026-12-20T10:00\"}'")),
    ]);
  }


  // ---------- ajustes ----------
  async function viewAjustes() {
    var cur = h("input", { type: "password", placeholder: "Contraseña actual" });
    var nw = h("input", { type: "password", placeholder: "Nueva contraseña (mínimo 10 caracteres)" });
    shell([
      h("h1", null, "Ajustes"),
      state.role === "reviewer" ? null : h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Cambiar contraseña"), cur, h("div", { style: "height:8px" }), nw,
        h("div", { style: "margin-top:12px" }, h("button", { class: "btn", onclick: async function () {
          try { await api("POST", "/api/password", { current: cur.value, next: nw.value }); toast("Contraseña cambiada"); cur.value = ""; nw.value = ""; } catch (e) { toast(e.message); }
        } }, "Guardar"))),
      h("div", { class: "card" }, h("p", { class: "muted" }, "Las horas se manejan en hora de Bogotá (UTC-5). Los envíos que fallan por un problema temporal se reintentan solos hasta 3 veces."),
        h("button", { class: "btn sec", onclick: async function () { await api("POST", "/api/logout"); renderLogin(); } }, "Cerrar sesión")),
    ]);
  }

  var awaitingPostiz = false;
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && awaitingPostiz) {
      awaitingPostiz = false;
      api("POST", "/api/postiz/sync").then(function () { toast("Cuentas sincronizadas desde Postiz"); if (state.view === "cuentas") route(); }).catch(function (e) { toast(e.message); });
    }
  });

  async function boot() {
    var me = await (await fetch("/api/me", { credentials: "same-origin" })).json();
    state.baseUrl = me.baseUrl || location.origin;
    state.role = me.role || "admin";
    if (!me.loggedIn) { renderLogin(); return; }
    window.onhashchange = route;
    route();
  }
  boot();
})();
