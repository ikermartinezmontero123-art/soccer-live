/* Fútbol Live - app.js
   Todo el código de la app está en este archivo.
   Datos: API-Football (v3.football.api-sports.io). La API key se guarda en el dispositivo. */
(function () {
  "use strict";

  // ---------- Configuración ----------
  var API_BASE = "https://v3.football.api-sports.io";
  var TIMEZONE = "Europe/Madrid";
  var LIVE_REFRESH_MS = 120000; // 2 minutos, para no gastar las 100 peticiones diarias
  var LEAGUES = [
    { id: 140, short: "LaLiga" },
    { id: 39, short: "Premier" },
    { id: 135, short: "Serie A" },
    { id: 78, short: "Bundesliga" },
    { id: 61, short: "Ligue 1" },
    { id: 2, short: "Champions" },
    { id: 3, short: "Europa L." },
    { id: 848, short: "Conference" }
  ];
  var LEAGUE_IDS = LEAGUES.map(function (l) { return l.id; });
  var LIVE_CODES = ["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"];
  var DONE_CODES = ["FT", "AET", "PEN"];
  var KEY_STORAGE = "fl_api_key";
  var CACHE_PREFIX = "fl_cache_";

  // ---------- Estado ----------
  var state = {
    date: todayStr(0),
    league: 0, // 0 = todas
    fixtures: [],
    timer: null,
    current: null, // partido abierto
    tab: "events"
  };

  // ---------- Utilidades ----------
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function pad(n) { return n < 10 ? "0" + n : "" + n; }

  function todayStr(offset) {
    var d = new Date();
    d.setDate(d.getDate() + (offset || 0));
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function timeStr(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "--:--";
    return pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function prettyDate(str) {
    var p = str.split("-");
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
  }

  function isLive(f) { return LIVE_CODES.indexOf(f.fixture.status.short) !== -1; }
  function isDone(f) { return DONE_CODES.indexOf(f.fixture.status.short) !== -1; }

  function num(v) {
    var n = parseFloat(v);
    return isFinite(n) ? n : 0;
  }

  function pct(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }

  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }

  function img(src, alt, cls) {
    if (!src) return "";
    return '<img src="' + esc(src) + '" alt="' + esc(alt || "") + '"' + (cls ? ' class="' + cls + '"' : "") +
      ' loading="lazy" onerror="this.style.visibility=\'hidden\'">';
  }

  function getKey() {
    try { return (localStorage.getItem(KEY_STORAGE) || "").trim(); } catch (e) { return ""; }
  }

  // ---------- Caché (localStorage) ----------
  function cacheGet(key) {
    try {
      var raw = localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (Date.now() > obj.exp) return null;
      return obj.data;
    } catch (e) { return null; }
  }

  function cacheSet(key, data, ttlMs) {
    var value = JSON.stringify({ exp: Date.now() + ttlMs, data: data });
    try {
      localStorage.setItem(CACHE_PREFIX + key, value);
    } catch (e) {
      // Si se llena el almacenamiento, borra la caché antigua y lo intenta otra vez
      clearCache();
      try { localStorage.setItem(CACHE_PREFIX + key, value); } catch (e2) { /* sin caché */ }
    }
  }

  function clearCache() {
    try {
      var del = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) del.push(k);
      }
      del.forEach(function (k) { localStorage.removeItem(k); });
    } catch (e) { /* nada */ }
  }

  // ---------- Llamadas a la API ----------
  function ApiError(msg, kind) {
    this.message = msg;
    this.kind = kind || "api";
  }

  function api(path, params, ttlMs) {
    var qs = Object.keys(params || {}).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&");
    var url = API_BASE + path + (qs ? "?" + qs : "");
    var cacheKey = path + "?" + qs;

    if (ttlMs > 0) {
      var cached = cacheGet(cacheKey);
      if (cached) return Promise.resolve(cached);
    }

    var key = getKey();
    if (!key) return Promise.reject(new ApiError("Falta la API key.", "nokey"));

    return fetch(url, { headers: { "x-apisports-key": key } })
      .catch(function () {
        throw new ApiError("No se pudo conectar con la API. Revisa tu conexión (en el wifi de la empresa puede estar bloqueada: prueba con datos móviles).", "network");
      })
      .then(function (res) {
        var remaining = res.headers.get("x-ratelimit-requests-remaining");
        if (remaining !== null) {
          try { localStorage.setItem("fl_quota", remaining + "|" + Date.now()); } catch (e) { /* nada */ }
        }
        if (res.status === 401 || res.status === 403) throw new ApiError("La API key no es válida.", "badkey");
        if (res.status === 429) throw new ApiError("Has superado el límite de peticiones. Espera un poco.", "limit");
        if (!res.ok) throw new ApiError("Error del servidor (" + res.status + ").", "api");
        return res.json();
      })
      .then(function (json) {
        var errs = json && json.errors;
        var msgs = [];
        if (errs && !Array.isArray(errs) && typeof errs === "object") {
          Object.keys(errs).forEach(function (k) { msgs.push(errs[k]); });
        } else if (Array.isArray(errs)) {
          msgs = errs.slice();
        }
        if (msgs.length) {
          var text = msgs.join(" ");
          var kind = /token|key|subscri/i.test(text) ? "badkey" : (/limit|request/i.test(text) ? "limit" : "api");
          throw new ApiError("La API dice: " + text, kind);
        }
        var data = (json && json.response) || [];
        if (ttlMs > 0) cacheSet(cacheKey, data, ttlMs);
        return data;
      });
  }

  // ---------- Lista de partidos ----------
  function loadFixtures(silent) {
    var content = $("content");
    if (!getKey()) {
      content.innerHTML = '<div class="empty"><p><b>Primero pega tu API key</b></p>' +
        '<p>Pulsa el engranaje ⚙ de arriba a la derecha.</p>' +
        '<button type="button" class="btn primary" id="btnOpenSettings2">Abrir ajustes</button></div>';
      $("btnOpenSettings2").addEventListener("click", openSettings);
      openSettings();
      return;
    }
    if (!silent) {
      content.innerHTML = '<div class="loading"><div class="spinner"></div>Cargando partidos…</div>';
    }

    var isToday = state.date === todayStr(0);
    var isPast = state.date < todayStr(0);
    var ttl = isPast ? 6 * 3600000 : (isToday ? 60000 : 30 * 60000);
    if (silent) ttl = 0; // refresco en directo: siempre datos nuevos

    api("/fixtures", { date: state.date, timezone: TIMEZONE }, ttl)
      .then(function (list) {
        state.fixtures = list.filter(function (f) {
          return f && f.league && LEAGUE_IDS.indexOf(f.league.id) !== -1;
        });
        renderFilters();
        renderFixtures();
        scheduleRefresh();
        updateFooter();
      })
      .catch(function (err) {
        if (silent) return; // si falla un refresco automático, se queda lo que había
        showError(content, err, function () { loadFixtures(false); });
      });
  }

  function showError(el, err, retry) {
    var msg = err && err.message ? err.message : "Error desconocido.";
    var extra = "";
    if (err && err.kind === "badkey") extra = "<p>Vuelve a copiar la key (sin espacios) y pégala en ⚙ Ajustes.</p>";
    if (err && /season|plan|date/i.test(msg)) {
      extra = "<p>Tu plan gratuito de API-Football no da acceso a estos datos. Prueba con otra fecha o revisa tu plan en dashboard.api-football.com.</p>";
    }
    el.innerHTML = '<div class="error-box"><p><b>No se han podido cargar los datos</b></p><p>' + esc(msg) + "</p>" + extra +
      '<button type="button" class="btn">Reintentar</button></div>';
    el.querySelector(".btn").addEventListener("click", retry);
  }

  function renderFilters() {
    var box = $("leagueFilters");
    var present = {};
    state.fixtures.forEach(function (f) { present[f.league.id] = f.league; });
    var html = '<button type="button" class="chip' + (state.league === 0 ? " active" : "") + '" data-league="0">Todas</button>';
    LEAGUES.forEach(function (l) {
      if (!present[l.id]) return;
      html += '<button type="button" class="chip' + (state.league === l.id ? " active" : "") + '" data-league="' + l.id + '">' +
        img(present[l.id].logo, "") + esc(l.short) + "</button>";
    });
    box.innerHTML = html;
    if (state.league !== 0 && !present[state.league]) state.league = 0;
  }

  function renderFixtures() {
    var content = $("content");
    var list = state.fixtures.filter(function (f) { return state.league === 0 || f.league.id === state.league; });
    if (!list.length) {
      content.innerHTML = '<div class="empty">No hay partidos de las grandes competiciones el ' + esc(prettyDate(state.date)) + ".</div>";
      return;
    }
    var groups = {};
    list.forEach(function (f) {
      (groups[f.league.id] = groups[f.league.id] || []).push(f);
    });
    var html = "";
    LEAGUES.forEach(function (l) {
      var g = groups[l.id];
      if (!g) return;
      g.sort(function (a, b) { return a.fixture.timestamp - b.fixture.timestamp; });
      var lg = g[0].league;
      html += '<section class="league"><div class="league-head">' + img(lg.logo, "") +
        '<div><div class="name">' + esc(lg.name) + '</div><div class="country">' + esc(lg.country || "") +
        (lg.round ? " · " + esc(lg.round) : "") + "</div></div></div>";
      g.forEach(function (f) { html += matchRow(f); });
      html += "</section>";
    });
    content.innerHTML = html;
  }

  function statusText(f) {
    var s = f.fixture.status;
    if (isLive(f)) {
      if (s.short === "HT") return "Desc.";
      if (s.short === "P") return "Pen.";
      if (s.short === "SUSP" || s.short === "INT") return "Parado";
      return (s.elapsed != null ? s.elapsed : "") + (s.extra ? "+" + s.extra : "") + "'";
    }
    if (isDone(f)) return s.short === "FT" ? "Final" : s.short === "AET" ? "Final (pró.)" : "Final (pen.)";
    if (s.short === "PST") return "Aplazado";
    if (s.short === "CANC") return "Cancelado";
    if (s.short === "ABD") return "Suspendido";
    if (s.short === "TBD") return "Por conf.";
    return timeStr(f.fixture.date);
  }

  function matchRow(f) {
    var live = isLive(f);
    var started = live || isDone(f);
    var hg = f.goals.home, ag = f.goals.away;
    var hw = f.teams.home.winner === true, aw = f.teams.away.winner === true;
    return '<button type="button" class="match" data-id="' + f.fixture.id + '">' +
      '<div class="status' + (live ? " live" : "") + '">' + esc(statusText(f)) + "</div>" +
      '<div class="teams">' +
      '<div class="team' + (hw ? " winner" : "") + '">' + img(f.teams.home.logo, "") + "<span>" + esc(f.teams.home.name) + "</span></div>" +
      '<div class="team' + (aw ? " winner" : "") + '">' + img(f.teams.away.logo, "") + "<span>" + esc(f.teams.away.name) + "</span></div>" +
      "</div>" +
      '<div class="scores' + (live ? " live" : "") + '"><span>' + (started && hg != null ? hg : "") + "</span><span>" +
      (started && ag != null ? ag : "") + "</span></div></button>";
  }

  function scheduleRefresh() {
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    var anyLive = state.fixtures.some(isLive);
    if (!anyLive || state.date !== todayStr(0)) return;
    state.timer = setTimeout(function () {
      if (document.visibilityState === "visible") {
        loadFixtures(true);
        if (state.current && !$("matchSheet").hidden) openMatch(state.current, true);
      } else {
        scheduleRefresh();
      }
    }, LIVE_REFRESH_MS);
  }

  function updateFooter() {
    var t = new Date();
    var txt = "Actualizado a las " + pad(t.getHours()) + ":" + pad(t.getMinutes());
    if (state.fixtures.some(isLive) && state.date === todayStr(0)) txt += " · en directo se actualiza cada 2 min";
    $("footerNote").textContent = txt;
  }

  function setDate(str) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return;
    state.date = str;
    $("datePicker").value = str;
    var chips = document.querySelectorAll(".dates .chip[data-offset]");
    Array.prototype.forEach.call(chips, function (c) {
      c.classList.toggle("active", todayStr(+c.getAttribute("data-offset")) === str);
    });
    $("datePicker").classList.toggle("active", [-1, 0, 1].every(function (o) { return todayStr(o) !== str; }));
    loadFixtures(false);
  }

  // ---------- Detalle del partido ----------
  function openMatch(id, silent) {
    state.current = id;
    var sheet = $("matchSheet");
    sheet.hidden = false;
    document.body.style.overflow = "hidden";
    var base = state.fixtures.filter(function (f) { return f.fixture.id === id; })[0];
    if (base && !silent) renderMatchHeader(base);
    if (!silent) {
      state.tab = "events";
      setTabActive();
      $("matchBody").innerHTML = '<div class="loading"><div class="spinner"></div>Cargando…</div>';
    }
    var ttl = base && isDone(base) ? 24 * 3600000 : (silent ? 0 : 60000);
    api("/fixtures", { id: id }, ttl)
      .then(function (r) {
        if (state.current !== id) return;
        var f = r[0];
        if (!f) { $("matchBody").innerHTML = '<div class="empty">No hay datos de este partido.</div>'; return; }
        state.detail = f;
        renderMatchHeader(f);
        if (!silent || state.tab === "events" || state.tab === "stats" || state.tab === "lineups") renderTab();
      })
      .catch(function (err) {
        if (silent) return;
        showError($("matchBody"), err, function () { openMatch(id, false); });
      });
  }

  function closeSheets() {
    $("matchSheet").hidden = true;
    $("settingsSheet").hidden = true;
    document.body.style.overflow = "";
    state.current = null;
    state.detail = null;
  }

  function renderMatchHeader(f) {
    var live = isLive(f);
    var started = live || isDone(f);
    $("matchHeader").innerHTML = '<div class="mh"><div class="comp">' + esc(f.league.name) +
      (f.league.round ? " · " + esc(f.league.round) : "") + "</div>" +
      '<div class="row3"><div class="t">' + img(f.teams.home.logo, "") + esc(f.teams.home.name) + "</div>" +
      '<div><div class="big">' + (started ? esc(f.goals.home) + " - " + esc(f.goals.away) : timeStr(f.fixture.date)) + "</div>" +
      '<div class="st' + (live ? " live" : "") + '">' + esc(statusText(f)) + "</div></div>" +
      '<div class="t">' + img(f.teams.away.logo, "") + esc(f.teams.away.name) + "</div></div>" +
      (f.fixture.venue && f.fixture.venue.name ? '<div class="st">' + esc(f.fixture.venue.name) + "</div>" : "") +
      "</div>";
  }

  function setTabActive() {
    var tabs = document.querySelectorAll("#matchTabs .tab");
    Array.prototype.forEach.call(tabs, function (t) {
      t.classList.toggle("active", t.getAttribute("data-tab") === state.tab);
    });
  }

  function renderTab() {
    var f = state.detail;
    var body = $("matchBody");
    if (!f) return;
    if (state.tab === "events") body.innerHTML = renderEvents(f);
    else if (state.tab === "stats") body.innerHTML = renderStats(f);
    else if (state.tab === "lineups") body.innerHTML = renderLineups(f);
    else if (state.tab === "standings") loadStandings(f);
    else if (state.tab === "analysis") loadAnalysis(f);
  }

  function renderEvents(f) {
    var evs = f.events || [];
    if (!evs.length) {
      return '<div class="empty">' + (isLive(f) || isDone(f) ? "Todavía no hay datos de goles y tarjetas." : "El partido aún no ha empezado.") + "</div>";
    }
    var homeId = f.teams.home.id;
    return evs.map(function (e) {
      var icon = "", text = "";
      var player = e.player && e.player.name ? e.player.name : "";
      var assist = e.assist && e.assist.name ? e.assist.name : "";
      if (e.type === "Goal") {
        icon = "⚽";
        text = esc(player) + (e.detail === "Own Goal" ? " (p.p.)" : e.detail === "Penalty" ? " (pen.)" : e.detail === "Missed Penalty" ? " (penalti fallado)" : "");
        if (assist && e.detail === "Normal Goal") text += '<div class="sub">Asist.: ' + esc(assist) + "</div>";
      } else if (e.type === "Card") {
        icon = e.detail === "Yellow Card" ? "🟨" : "🟥";
        text = esc(player);
      } else if (e.type === "subst") {
        icon = "🔁";
        text = esc(assist) + '<div class="sub">Sale: ' + esc(player) + "</div>";
      } else if (e.type === "Var") {
        icon = "📺";
        text = "VAR: " + esc(e.detail || "") + (player ? '<div class="sub">' + esc(player) + "</div>" : "");
      } else {
        return "";
      }
      var min = (e.time && e.time.elapsed != null ? e.time.elapsed : "") + (e.time && e.time.extra ? "+" + e.time.extra : "") + "'";
      var away = e.team && e.team.id !== homeId;
      return '<div class="ev' + (away ? " away" : "") + '"><div class="min">' + esc(min) + "</div><div>" + icon + " " + text + "</div></div>";
    }).join("");
  }

  var STAT_NAMES = {
    "Ball Possession": "Posesión",
    "Total Shots": "Tiros",
    "Shots on Goal": "Tiros a puerta",
    "Corner Kicks": "Córners",
    "Fouls": "Faltas",
    "Offsides": "Fueras de juego",
    "Yellow Cards": "Amarillas",
    "Red Cards": "Rojas",
    "Goalkeeper Saves": "Paradas",
    "Total passes": "Pases",
    "Passes %": "Precisión de pase",
    "expected_goals": "Goles esperados (xG)"
  };

  function renderStats(f) {
    var st = f.statistics || [];
    if (st.length < 2) return '<div class="empty">No hay estadísticas para este partido.</div>';
    var h = st[0].statistics || [], a = st[1].statistics || [];
    var html = "";
    Object.keys(STAT_NAMES).forEach(function (name) {
      var hs = h.filter(function (x) { return x.type === name; })[0];
      var as = a.filter(function (x) { return x.type === name; })[0];
      if (!hs && !as) return;
      var hv = hs && hs.value != null ? hs.value : 0;
      var av = as && as.value != null ? as.value : 0;
      var hn = num(hv), an = num(av);
      var total = hn + an;
      var hp = total > 0 ? (hn / total) * 100 : 50;
      html += '<div class="stat"><div class="lab"><span>' + esc(hv) + "</span><span>" + esc(STAT_NAMES[name]) +
        "</span><span>" + esc(av) + '</span></div><div class="bar"><div class="h" style="width:' + hp.toFixed(1) +
        '%"></div><div class="a" style="width:' + (100 - hp).toFixed(1) + '%"></div></div></div>';
    });
    return html || '<div class="empty">No hay estadísticas para este partido.</div>';
  }

  function renderLineups(f) {
    var lu = f.lineups || [];
    if (lu.length < 2) return '<div class="empty">Las alineaciones salen más o menos una hora antes del partido.</div>';
    return '<div class="lineups">' + lu.map(function (t) {
      var xi = (t.startXI || []).map(function (p) {
        return "<li>" + esc(p.player.name) + (p.player.number != null ? ' <span class="sub">#' + esc(p.player.number) + "</span>" : "") + "</li>";
      }).join("");
      var subs = (t.substitutes || []).map(function (p) { return esc(p.player.name); }).join(", ");
      return '<div class="lu"><h4>' + esc(t.team.name) + '</h4><div class="form">' + esc(t.formation || "") + "</div><ol>" + xi + "</ol>" +
        (subs ? '<div class="coach">Suplentes: ' + subs + "</div>" : "") +
        (t.coach && t.coach.name ? '<div class="coach">Entrenador: ' + esc(t.coach.name) + "</div>" : "") + "</div>";
    }).join("") + "</div>";
  }

  function loadStandings(f) {
    var body = $("matchBody");
    var id = f.fixture.id;
    body.innerHTML = '<div class="loading"><div class="spinner"></div>Cargando clasificación…</div>';
    api("/standings", { league: f.league.id, season: f.league.season }, 6 * 3600000)
      .then(function (r) {
        if (state.current !== id || state.tab !== "standings") return;
        var groups = r[0] && r[0].league && r[0].league.standings ? r[0].league.standings : [];
        if (!groups.length) { body.innerHTML = '<div class="empty">No hay clasificación para esta competición.</div>'; return; }
        var ids = [f.teams.home.id, f.teams.away.id];
        // Si hay grupos (Champions…), muestra solo los grupos donde están los equipos
        var shown = groups.filter(function (g) {
          return g.some(function (row) { return ids.indexOf(row.team.id) !== -1; });
        });
        if (!shown.length) shown = groups.slice(0, 1);
        body.innerHTML = shown.map(function (g) {
          var title = g[0] && g[0].group && groups.length > 1 ? "<p class=\"hint\">" + esc(g[0].group) + "</p>" : "";
          return title + '<table class="std"><thead><tr><th>#</th><th style="text-align:left">Equipo</th><th>PJ</th><th>DG</th><th>Pts</th></tr></thead><tbody>' +
            g.map(function (row) {
              var hl = ids.indexOf(row.team.id) !== -1;
              return "<tr" + (hl ? ' class="hl"' : "") + "><td>" + esc(row.rank) + '</td><td class="tn"><div>' + img(row.team.logo, "") +
                esc(row.team.name) + "</div></td><td>" + esc(row.all.played) + "</td><td>" + esc(row.goalsDiff) + "</td><td>" + esc(row.points) + "</td></tr>";
            }).join("") + "</tbody></table>";
        }).join("");
      })
      .catch(function (err) {
        if (state.current !== id || state.tab !== "standings") return;
        showError(body, err, function () { loadStandings(f); });
      });
  }

  // ---------- Análisis ----------
  function teamLast(teamId, season) {
    var ttl = 12 * 3600000;
    return api("/fixtures", { team: teamId, last: 10, timezone: TIMEZONE }, ttl)
      .catch(function () {
        // Plan alternativo: partidos de toda la temporada y nos quedamos con los 10 últimos
        return api("/fixtures", { team: teamId, season: season, timezone: TIMEZONE }, ttl);
      })
      .then(function (list) {
        return list.filter(isDone)
          .sort(function (a, b) { return b.fixture.timestamp - a.fixture.timestamp; })
          .slice(0, 10);
      });
  }

  function soft(p) {
    // Si una petición opcional falla, el análisis sigue con lo que haya
    return p.catch(function () { return null; });
  }

  function loadAnalysis(f) {
    var body = $("matchBody");
    var id = f.fixture.id;
    var H = f.teams.home, A = f.teams.away;
    var season = f.league.season;
    body.innerHTML = '<div class="loading"><div class="spinner"></div>Analizando los últimos partidos…</div>';

    Promise.all([
      teamLast(H.id, season),
      teamLast(A.id, season),
      soft(api("/fixtures/headtohead", { h2h: H.id + "-" + A.id, last: 10 }, 12 * 3600000)),
      soft(api("/teams/statistics", { league: f.league.id, season: season, team: H.id }, 12 * 3600000)),
      soft(api("/teams/statistics", { league: f.league.id, season: season, team: A.id }, 12 * 3600000)),
      soft(api("/players/topscorers", { league: f.league.id, season: season }, 24 * 3600000)),
      soft(api("/players/topyellowcards", { league: f.league.id, season: season }, 24 * 3600000))
    ]).then(function (res) {
      if (state.current !== id || state.tab !== "analysis") return;
      body.innerHTML = renderAnalysis(f, {
        home: res[0], away: res[1],
        h2h: (res[2] || []).filter(isDone),
        hStats: res[3], aStats: res[4],
        scorers: res[5] || [], yellows: res[6] || []
      });
    }).catch(function (err) {
      if (state.current !== id || state.tab !== "analysis") return;
      showError(body, err, function () { loadAnalysis(f); });
    });
  }

  function summarize(list, teamId) {
    var s = { n: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, over25: 0, btts: 0, scored: 0, conceded: 0, form: [] };
    list.forEach(function (m) {
      var home = m.teams.home.id === teamId;
      var gf = home ? m.goals.home : m.goals.away;
      var ga = home ? m.goals.away : m.goals.home;
      if (gf == null || ga == null) return;
      s.n++;
      s.gf += gf; s.ga += ga;
      if (gf + ga > 2.5) s.over25++;
      if (gf > 0 && ga > 0) s.btts++;
      if (gf > 0) s.scored++;
      if (ga > 0) s.conceded++;
      var r = gf > ga ? "W" : gf === ga ? "D" : "L";
      s[r === "W" ? "w" : r === "D" ? "d" : "l"]++;
      s.form.push(r);
    });
    s.ppg = s.n ? (s.w * 3 + s.d) / s.n : 0;
    s.gd = s.n ? (s.gf - s.ga) / s.n : 0;
    return s;
  }

  function confClass(c) { return c >= 65 ? "high" : c >= 55 ? "mid" : "low"; }

  function pick(title, value, conf, why) {
    return '<div class="pick"><div class="ph"><div><div class="pt">' + esc(title) + '</div><div class="pv">' + esc(value) +
      '</div></div><div class="conf ' + confClass(conf) + '">' + conf + "%</div></div><div class=\"why\">" + why + "</div></div>";
  }

  function cardsPerGame(stats) {
    if (!stats || !stats.cards || !stats.fixtures) return null;
    var played = stats.fixtures.played && stats.fixtures.played.total;
    if (!played) return null;
    var total = 0;
    ["yellow", "red"].forEach(function (c) {
      var obj = stats.cards[c] || {};
      Object.keys(obj).forEach(function (k) { total += num(obj[k] && obj[k].total); });
    });
    return { avg: total / played, played: played };
  }

  function topPlayerOf(list, teamId, field) {
    var best = null;
    list.forEach(function (p) {
      var st = (p.statistics || []).filter(function (s) { return s.team && s.team.id === teamId; })[0];
      if (!st) return;
      var v = field === "goals" ? num(st.goals && st.goals.total) : num(st.cards && st.cards.yellow);
      if (v > 0 && (!best || v > best.v)) best = { name: p.player.name, v: v };
    });
    return best;
  }

  function renderAnalysis(f, d) {
    var H = f.teams.home, A = f.teams.away;
    var hs = summarize(d.home, H.id), as = summarize(d.away, A.id);
    var h2 = summarize(d.h2h, H.id);
    var html = '<div class="warn">Solo orientativo, calculado con partidos anteriores. No garantiza resultados. Juego responsable, +18.</div>';

    if (!hs.n || !as.n) {
      return html + '<div class="empty">No hay suficientes partidos anteriores para hacer el análisis.</div>';
    }

    // Forma
    function dots(s) {
      return s.form.slice(0, 10).map(function (r) {
        return '<span class="dot ' + r + '">' + (r === "W" ? "G" : r === "D" ? "E" : "P") + "</span>";
      }).join("");
    }
    html += '<div class="forms"><div class="formbox"><b>' + esc(H.name) + '</b><div class="dots">' + dots(hs) + "</div></div>" +
      '<div class="formbox"><b>' + esc(A.name) + '</b><div class="dots">' + dots(as) + "</div></div></div>";

    // 1X2: fuerza = puntos por partido + diferencia de goles, más un pequeño ajuste por el H2H
    var strengthH = hs.ppg + hs.gd * 0.4 + 0.25; // 0.25 = ventaja de jugar en casa
    var strengthA = as.ppg + as.gd * 0.4;
    if (h2.n >= 3) strengthH += ((h2.w - h2.l) / h2.n) * 0.4;
    var diff = strengthH - strengthA;
    var pDraw = clamp(0.28 - Math.abs(diff) * 0.05, 0.15, 0.3);
    var pHome = clamp(0.5 + diff * 0.16, 0.08, 0.85) * (1 - pDraw);
    var pAway = (1 - pDraw) - pHome;
    var probs = [{ k: "1", label: "Gana " + H.name, p: pHome }, { k: "X", label: "Empate", p: pDraw }, { k: "2", label: "Gana " + A.name, p: pAway }];
    probs.sort(function (a, b) { return b.p - a.p; });
    var res;
    var whyRes = esc(H.name) + ": " + hs.w + "G " + hs.d + "E " + hs.l + "P en sus últimos " + hs.n + " partidos. " +
      esc(A.name) + ": " + as.w + "G " + as.d + "E " + as.l + "P en sus últimos " + as.n + "." +
      (h2.n ? " Enfrentamientos directos (últimos " + h2.n + "): " + h2.w + " victorias de " + esc(H.name) + ", " + h2.d + " empates, " + h2.l + " de " + esc(A.name) + "." : "");
    if (probs[0].p >= 0.5) {
      res = pick("Resultado (1X2)", probs[0].label, Math.round(probs[0].p * 100), whyRes);
    } else {
      var dc = pHome >= pAway ? { l: "1X (" + H.name + " o empate)", p: pHome + pDraw } : { l: "X2 (" + A.name + " o empate)", p: pAway + pDraw };
      res = pick("Resultado (doble oportunidad)", dc.l, Math.round(dc.p * 100), whyRes + " Partido igualado: mejor cubrir el empate.");
    }
    html += res;

    // Goles +/-2.5
    var samples = hs.n + as.n + h2.n;
    var overRate = (hs.over25 + as.over25 + h2.over25) / samples;
    var avgGoals = ((hs.gf + hs.ga) / hs.n + (as.gf + as.ga) / as.n) / 2;
    var whyGoals = "Más de 2,5 goles en " + hs.over25 + " de " + hs.n + " partidos de " + esc(H.name) + " y en " + as.over25 + " de " + as.n +
      " de " + esc(A.name) + (h2.n ? " (y en " + h2.over25 + " de " + h2.n + " enfrentamientos directos)" : "") +
      ". Media de " + avgGoals.toFixed(1).replace(".", ",") + " goles por partido.";
    if (overRate >= 0.5) html += pick("Goles", "Más de 2,5 goles", Math.round(clamp(overRate, 0, 0.9) * 100), whyGoals);
    else html += pick("Goles", "Menos de 2,5 goles", Math.round(clamp(1 - overRate, 0, 0.9) * 100), whyGoals);

    // Ambos marcan
    var bttsRate = (hs.btts + as.btts + h2.btts) / samples;
    var whyBtts = esc(H.name) + " marcó en " + hs.scored + " de " + hs.n + " y recibió gol en " + hs.conceded + ". " +
      esc(A.name) + " marcó en " + as.scored + " de " + as.n + " y recibió gol en " + as.conceded + ".";
    if (bttsRate >= 0.5) html += pick("Ambos marcan", "Sí", Math.round(clamp(bttsRate, 0, 0.9) * 100), whyBtts);
    else html += pick("Ambos marcan", "No", Math.round(clamp(1 - bttsRate, 0, 0.9) * 100), whyBtts);

    // Tarjetas
    var ch = cardsPerGame(d.hStats), ca = cardsPerGame(d.aStats);
    if (ch && ca) {
      var totalCards = ch.avg + ca.avg;
      var line = 4.5;
      var over = totalCards >= line;
      var conf = Math.round(clamp(50 + Math.abs(totalCards - line) * 12, 50, 75));
      html += pick("Tarjetas", (over ? "Más" : "Menos") + " de 4,5 tarjetas", conf,
        esc(H.name) + " recibe " + ch.avg.toFixed(1).replace(".", ",") + " tarjetas por partido y " + esc(A.name) + " " +
        ca.avg.toFixed(1).replace(".", ",") + " (en esta competición). Suma estimada: " + totalCards.toFixed(1).replace(".", ",") + ".");
    }

    // Jugadores
    var sh = topPlayerOf(d.scorers, H.id, "goals"), sa = topPlayerOf(d.scorers, A.id, "goals");
    var yh = topPlayerOf(d.yellows, H.id, "yellow"), ya = topPlayerOf(d.yellows, A.id, "yellow");
    var players = [];
    if (sh) players.push("⚽ " + esc(sh.name) + " (" + esc(H.name) + "): " + sh.v + " goles en la competición.");
    if (sa) players.push("⚽ " + esc(sa.name) + " (" + esc(A.name) + "): " + sa.v + " goles en la competición.");
    if (yh) players.push("🟨 " + esc(yh.name) + " (" + esc(H.name) + "): " + yh.v + " amarillas.");
    if (ya) players.push("🟨 " + esc(ya.name) + " (" + esc(A.name) + "): " + ya.v + " amarillas.");
    if (players.length) {
      html += '<div class="pick"><div class="pt">Jugadores a seguir</div><div class="why" style="margin-top:6px">' + players.join("<br>") + "</div></div>";
    }

    html += '<p class="hint">Basado en ' + hs.n + " + " + as.n + " partidos recientes" + (h2.n ? " y " + h2.n + " enfrentamientos directos" : "") + ".</p>";
    return html;
  }

  // ---------- Ajustes ----------
  function openSettings() {
    $("apiKeyInput").value = getKey();
    $("settingsMsg").textContent = "";
    $("settingsMsg").className = "msg";
    var q = null;
    try { q = localStorage.getItem("fl_quota"); } catch (e) { /* nada */ }
    $("quotaInfo").textContent = q ? "Peticiones que te quedan hoy (último dato): " + q.split("|")[0] : "";
    $("settingsSheet").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function saveKey() {
    var v = $("apiKeyInput").value.replace(/\s+/g, "");
    var msg = $("settingsMsg");
    if (v.length < 20) {
      msg.textContent = "La key parece incompleta. Cópiala entera desde la web de API-Football.";
      msg.className = "msg bad";
      return;
    }
    try { localStorage.setItem(KEY_STORAGE, v); } catch (e) {
      msg.textContent = "No se pudo guardar (¿modo incógnito?).";
      msg.className = "msg bad";
      return;
    }
    msg.textContent = "Comprobando la key…";
    msg.className = "msg";
    api("/status", {}, 0).then(function (r) {
      var reqs = r && r.requests ? r.requests : null;
      msg.textContent = "✓ Key correcta" + (reqs ? ". Hoy llevas " + reqs.current + " de " + reqs.limit_day + " peticiones." : ".");
      msg.className = "msg ok";
      setTimeout(function () { closeSheets(); loadFixtures(false); }, 900);
    }).catch(function (err) {
      msg.textContent = err.message;
      msg.className = "msg bad";
    });
  }

  // ---------- Eventos ----------
  function init() {
    // Fechas
    Array.prototype.forEach.call(document.querySelectorAll(".dates .chip[data-offset]"), function (b) {
      b.addEventListener("click", function () { setDate(todayStr(+b.getAttribute("data-offset"))); });
    });
    $("datePicker").addEventListener("change", function () { setDate(this.value); });

    // Filtro de liga
    $("leagueFilters").addEventListener("click", function (e) {
      var b = e.target.closest("[data-league]");
      if (!b) return;
      state.league = +b.getAttribute("data-league");
      renderFilters();
      renderFixtures();
    });

    // Abrir partido
    $("content").addEventListener("click", function (e) {
      var b = e.target.closest(".match");
      if (b) openMatch(+b.getAttribute("data-id"), false);
    });

    // Pestañas
    $("matchTabs").addEventListener("click", function (e) {
      var t = e.target.closest(".tab");
      if (!t) return;
      state.tab = t.getAttribute("data-tab");
      setTabActive();
      renderTab();
    });

    // Cerrar ventanas
    Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (el) {
      el.addEventListener("click", closeSheets);
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeSheets(); });

    // Botones de arriba
    $("btnSettings").addEventListener("click", openSettings);
    $("btnRefresh").addEventListener("click", function () {
      if (!getKey()) { openSettings(); return; }
      // Fuerza datos nuevos de esta fecha
      try { localStorage.removeItem(CACHE_PREFIX + "/fixtures?date=" + state.date + "&timezone=" + encodeURIComponent(TIMEZONE)); } catch (e) { /* nada */ }
      loadFixtures(false);
    });

    // Ajustes
    $("btnSaveKey").addEventListener("click", saveKey);
    $("apiKeyInput").addEventListener("keydown", function (e) { if (e.key === "Enter") saveKey(); });
    $("btnShowKey").addEventListener("click", function () {
      var i = $("apiKeyInput");
      i.type = i.type === "password" ? "text" : "password";
      this.textContent = i.type === "password" ? "Mostrar" : "Ocultar";
    });
    $("btnClearCache").addEventListener("click", function () {
      clearCache();
      $("settingsMsg").textContent = "Datos guardados borrados.";
      $("settingsMsg").className = "msg ok";
    });

    // Al volver a la app, si hay directo, actualiza
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible" && state.fixtures.some(isLive)) loadFixtures(true);
    });

    // Service worker (para instalarla como app)
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () { /* la web funciona igual */ });
      });
    }

    setDate(todayStr(0));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
