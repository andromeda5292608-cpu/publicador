(function () {
  "use strict";
  var app = document.getElementById("app");
  var state = { view: "publicar", providers: [], accounts: [], filter: "programadas", composer: { text: "", accounts: [], media: [], mode: "ahora", when: "", tiktok: {} }, newKey: null, baseUrl: location.origin, role: "admin" };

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
  var STATUS = { scheduled: "Programada", pending: "Pendiente", publishing: "Publicando", published: "Publicada", partial: "Parcial", failed: "Con error", cancelled: "Cancelada" };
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
  var VIEWS = [["publicar", "Publicar"], ["publicaciones", "Publicaciones"], ["cuentas", "Cuentas"], ["ia", "Conectar IA"], ["ajustes", "Ajustes"]];
  function shell(content) {
    app.innerHTML = "";
    app.appendChild(h("header", null,
      h("div", { class: "logo" }, "EI"),
      h("div", { class: "brand" }, "Publicador", h("small", null, "Empresa Inteligente")),
      h("nav", null, views().map(function (v) { return h("button", { class: state.view === v[0] ? "active" : "", onclick: function () { go(v[0]); } }, v[1]); }))));
    app.appendChild(h("main", null, content, h("p", { class: "muted", style: "margin-top:30px;text-align:center" }, (state.role === "reviewer" ? "Sesión de revisor / Reviewer session · " : ""), h("a", { href: "/privacidad" }, "Privacidad / Privacy"), " · ", h("a", { href: "/terminos" }, "Términos / Terms"), " · ", h("a", { href: "/borrar-datos" }, "Borrar datos / Data deletion"))));
  }
  function views() { return state.role === "reviewer" ? VIEWS.filter(function (v) { return v[0] !== "ia"; }) : VIEWS; }
  function go(view) { location.hash = view; }
  async function route() {
    var hash = location.hash.replace(/^#/, "");
    var parts = hash.split("?");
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
      state.accounts.forEach(function (a) {
        var on = c.accounts.indexOf(a.id) >= 0;
        accBox.appendChild(h("div", { class: "chip" + (on ? " on" : ""), onclick: function () {
          if (on) c.accounts = c.accounts.filter(function (x) { return x !== a.id; }); else c.accounts.push(a.id);
          drawAccounts(); updCounter(); drawTikTok();
        } }, (on ? "✓ " : "") + prov(a.provider).name + " · " + a.name));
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
    var send = h("button", { class: "btn", onclick: async function () {
      msg.innerHTML = "";
      var tkSel = state.accounts.some(function (a) { return a.provider === "tiktok" && c.accounts.indexOf(a.id) >= 0; });
      if (tkSel && !c.tiktok.privacy_level) { msg.appendChild(h("div", { class: "errors" }, "TikTok: elige quién puede ver el video.")); return; }
      if (tkSel && c.tiktok.commercial && !c.tiktok.brand_organic && !c.tiktok.brand_content) { msg.appendChild(h("div", { class: "errors" }, "TikTok: elige una opción de contenido comercial.")); return; }
      if (c.mode === "programar" && !c.when) { msg.appendChild(h("div", { class: "errors" }, "Elige la fecha y la hora.")); return; }
      send.disabled = true; send.textContent = c.mode === "ahora" ? "Publicando…" : "Programando…";
      try {
        var p = await api("POST", "/api/posts", {
          text: c.text, accountIds: c.accounts,
          media: c.media.map(function (m) { return m.mediaId ? { mediaId: m.mediaId } : { url: m.url, type: m.type }; }),
          scheduledAt: c.mode === "programar" ? c.when : null,
          options: tkSel ? { tiktok: { privacy_level: c.tiktok.privacy_level, allow_comment: !!c.tiktok.allow_comment, allow_duet: !!c.tiktok.allow_duet, allow_stitch: !!c.tiktok.allow_stitch, brand_organic: !!c.tiktok.brand_organic, brand_content: !!c.tiktok.brand_content } } : {},
        });
        state.composer = { text: "", accounts: c.accounts, media: [], mode: "ahora", when: "", tiktok: {} };
        toast(p.status === "scheduled" ? "Programada para " + fmt(p.scheduled_at) : "Estado: " + (STATUS[p.status] || p.status));
        state.filter = p.status === "scheduled" ? "programadas" : "todas";
        go("publicaciones");
      } catch (e) {
        msg.appendChild(h("div", { class: "errors" }, e.message, e.details ? h("ul", null, e.details.map(function (d) { return h("li", null, d); })) : null));
      } finally { send.disabled = false; send.textContent = c.mode === "ahora" ? "Publicar ahora" : "Programar"; }
    } }, c.mode === "ahora" ? "Publicar ahora" : "Programar");

    shell([
      h("h1", null, "Nueva publicación"),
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
  async function viewPublicaciones() {
    var f = FILTERS.find(function (x) { return x[0] === state.filter; }) || FILTERS[0];
    var posts = await api("GET", "/api/posts?limit=100" + (f[2] ? "&status=" + f[2] : ""));
    var list = posts.length ? posts.map(postCard) : [h("div", { class: "card muted" }, "No hay publicaciones aquí.")];
    shell([
      h("div", { class: "row" }, h("h1", { style: "flex:1" }, "Publicaciones"), h("button", { class: "btn sec small", onclick: route }, "Actualizar")),
      h("div", { class: "tabs" }, FILTERS.map(function (x) { return h("button", { class: x[0] === state.filter ? "active" : "", onclick: function () { state.filter = x[0]; route(); } }, x[1]); })),
      list,
    ]);
  }
  function postCard(p) {
    var hasPending = p.targets.some(function (t) { return t.status === "pending"; });
    var hasFailed = p.targets.some(function (t) { return t.status === "failed"; });
    async function act(method, url, okMsg) {
      try { await api(method, url); toast(okMsg); route(); } catch (e) { toast(e.message); }
    }
    return h("div", { class: "card" },
      h("div", { class: "row" }, badge(p.status), h("span", { class: "muted" }, fmt(p.scheduled_at)), h("span", { class: "muted" }, "· origen: " + p.source), h("span", { style: "flex:1" }),
        hasPending ? h("button", { class: "btn sec small", onclick: function () { if (confirm("¿Cancelar los envíos pendientes?")) act("POST", "/api/posts/" + p.id + "/cancel", "Cancelada"); } }, "Cancelar") : null,
        hasFailed ? h("button", { class: "btn sec small", onclick: function () { act("POST", "/api/posts/" + p.id + "/retry", "Reintentando"); } }, "Reintentar") : null,
        h("button", { class: "btn danger small", onclick: function () { if (confirm("¿Borrar este registro? (no borra lo ya publicado en las redes)")) act("DELETE", "/api/posts/" + p.id, "Borrada"); } }, "Borrar")),
      p.text ? h("div", { class: "post-text" }, p.text.length > 400 ? p.text.slice(0, 400) + "…" : p.text) : null,
      p.media.length ? h("div", { class: "chips" }, p.media.map(function (m) { return h("a", { class: "chip", href: m.url, target: "_blank" }, m.type === "image" ? h("img", { src: m.url, alt: "" }) : "🎬", m.type === "image" ? "imagen" : "video"); })) : null,
      p.targets.map(function (t) {
        return h("div", { class: "target" }, badge(t.status), h("strong", null, prov(t.provider).name), h("span", null, t.account_name),
          t.url ? h("a", { href: t.url, target: "_blank" }, "Ver publicación") : null,
          t.attempts ? h("span", { class: "muted" }, "intentos: " + t.attempts) : null,
          t.next_attempt_at && t.status === "pending" && t.attempts ? h("span", { class: "muted" }, "próximo intento: " + fmt(t.next_attempt_at)) : null,
          t.error ? h("div", { class: "err" }, t.error) : null);
      }));
  }

  // ---------- cuentas ----------
  async function viewCuentas() {
    await loadBase();
    var connected = state.accounts.map(function (a) {
      var p = prov(a.provider);
      var settingsForm = null;
      if (p.settingsFields && p.settingsFields.length) {
        var inputs = {};
        settingsForm = h("div", { class: "row", style: "margin-top:8px" }, p.settingsFields.map(function (f) {
          inputs[f.key] = h("input", { placeholder: f.label, value: (a.settings && a.settings[f.key]) || "" });
          return h("div", { style: "flex:1;min-width:180px" }, h("label", null, f.label), inputs[f.key]);
        }), h("button", { class: "btn sec small", style: "align-self:flex-end", onclick: async function () {
          var s = {}; Object.keys(inputs).forEach(function (k) { s[k] = inputs[k].value.trim(); });
          try { await api("PATCH", "/api/accounts/" + a.id, { settings: s }); toast("Guardado"); } catch (e) { toast(e.message); }
        } }, "Guardar"));
      }
      return h("div", { class: "card" }, h("div", { class: "row" }, h("strong", null, p.name), h("span", null, a.name), h("span", { class: "muted" }, a.handle || ""), h("span", { class: "muted" }, "id: " + a.id), h("span", { style: "flex:1" }),
        h("button", { class: "btn danger small", onclick: async function () { if (!confirm("¿Desconectar " + a.name + "?")) return; await api("DELETE", "/api/accounts/" + a.id); toast("Desconectada"); route(); } }, "Desconectar")), settingsForm);
    });
    var form = h("div");
    var cards = state.providers.map(function (p) {
      var action;
      if (p.kind === "oauth") {
        action = p.configured ? h("a", { class: "btn small", href: "/oauth/start/" + p.id, style: "text-decoration:none;text-align:center" }, "Conectar")
          : h("div", { class: "muted" }, "Falta configurar en el servidor: " + p.env.join(", "));
      } else {
        action = h("button", { class: "btn small", onclick: function () { showForm(p); } }, "Conectar");
      }
      return h("div", { class: "card prov" }, h("div", { class: "name" }, p.name), h("div", { class: "muted" }, p.help), p.review ? h("details", { class: "muted" }, h("summary", null, "Requisitos de la red"), p.review) : null, action);
    });
    function showForm(p) {
      form.innerHTML = "";
      var inputs = {};
      var err = h("div");
      form.appendChild(h("div", { class: "card", style: "border-color:var(--cyan)" },
        h("h2", { style: "margin-top:0" }, "Conectar " + p.name), h("p", { class: "muted" }, p.help),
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
    shell([
      h("h1", null, "Cuentas conectadas"),
      connected.length ? connected : h("div", { class: "card muted" }, "Todavía no hay cuentas conectadas."),
      form,
      h("h2", null, "Agregar una cuenta"),
      h("div", { class: "grid" }, cards),
      h("p", { class: "muted" }, "Para las redes con inicio de sesión (Facebook, Instagram, Threads, TikTok, YouTube, LinkedIn, Pinterest, Reddit) usa esta dirección de retorno en la app de desarrollador de cada red: " + state.baseUrl + "/oauth/callback/<red>  (por ejemplo " + state.baseUrl + "/oauth/callback/instagram)."),
    ]);
  }

  // ---------- conectar IA ----------
  async function viewIA() {
    var keys = await api("GET", "/api/keys");
    var mcpUrl = state.baseUrl + "/mcp";
    var newKeyBox = state.newKey ? h("div", { class: "okbox" }, "Copia tu clave nueva ahora (no se vuelve a mostrar): ", h("strong", null, state.newKey)) : null;
    state.newKey = null;
    var nameIn = h("input", { placeholder: "Nombre de la clave (p. ej. Claude Code)" });
    shell([
      h("h1", null, "Conectar Claude Code, Grok u otra IA"),
      h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, "Claves API"),
        keys.length ? keys.map(function (k) {
          return h("div", { class: "target" }, h("strong", null, k.name), h("span", { class: "muted" }, k.prefix + "…"), h("span", { class: "muted" }, "creada " + fmt(k.created_at)), h("span", { class: "muted" }, k.last_used_at ? "último uso " + fmt(k.last_used_at) : "sin uso"), h("span", { style: "flex:1" }),
            h("button", { class: "btn danger small", onclick: async function () { if (!confirm("¿Revocar esta clave?")) return; await api("DELETE", "/api/keys/" + k.id); route(); } }, "Revocar"));
        }) : h("div", { class: "muted" }, "No hay claves."),
        h("div", { class: "row", style: "margin-top:12px" }, h("div", { style: "flex:1;min-width:220px" }, nameIn), h("button", { class: "btn", onclick: async function () {
          var k = await api("POST", "/api/keys", { name: nameIn.value.trim() || "Clave" }); state.newKey = k.key; route();
        } }, "Crear clave")), newKeyBox),
      h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, "Servidor MCP"),
        h("p", null, "Dirección: ", h("strong", null, mcpUrl), " · autenticación: encabezado Authorization: Bearer TU_CLAVE"),
        h("p", { class: "muted" }, "Herramientas: list_accounts, create_post, list_posts, get_post, cancel_post, upload_media."),
        h("label", null, "Claude Code (en la terminal):"),
        h("pre", null, "claude mcp add --transport http publicador " + mcpUrl + " --header \"Authorization: Bearer TU_CLAVE\""),
        h("label", null, "Grok / otros clientes MCP remotos:"),
        h("pre", null, "URL del servidor: " + mcpUrl + "\nEncabezado: Authorization: Bearer TU_CLAVE\n(Si el cliente solo acepta una URL: " + mcpUrl + "?api_key=TU_CLAVE)")),
      h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, "API REST"),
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
