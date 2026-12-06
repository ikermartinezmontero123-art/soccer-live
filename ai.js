/* ===== Chat IA de apuestas (Fútbol Live) ===== */
(function () {
  'use strict';
  var KEY_STORE = 'gemini_key';
  var MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.0-flash-lite', 'gemini-flash-latest'];

  var sheet = document.getElementById('matchSheet');
  var header = document.getElementById('matchHeader');
  var body = document.getElementById('matchBody');
  var tabs = document.getElementById('matchTabs');
  if (!sheet || !header || !body) return;

  /* ---------- Estilos ---------- */
  var css = document.createElement('style');
  css.textContent =
    '#aiFab{position:absolute;right:16px;bottom:16px;z-index:20;width:56px;height:56px;border-radius:50%;border:0;' +
    'background:linear-gradient(135deg,#6d5dfc,#2bb3ff);color:#fff;font-weight:800;font-size:17px;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.45)}' +
    '#aiFab:focus-visible,#aiChat button:focus-visible,#aiChat input:focus-visible{outline:2px solid #2bb3ff;outline-offset:2px}' +
    '.sheet-panel{position:relative}' +
    '#aiChat{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;background:#0e1116;color:#e8eaed;border-radius:inherit}' +
    '#aiChat[hidden]{display:none}' +
    '#aiChat .ai-top{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #222831}' +
    '#aiChat .ai-title{font-weight:700}#aiChat .ai-sub{font-size:12px;color:#8b949e}' +
    '#aiChat .ai-x{background:none;border:0;color:#e8eaed;font-size:20px;cursor:pointer;padding:6px}' +
    '#aiMsgs{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}' +
    '.ai-m{max-width:88%;padding:10px 12px;border-radius:14px;line-height:1.45;font-size:14px;white-space:pre-wrap;word-wrap:break-word}' +
    '.ai-m.bot{background:#1a1f27;align-self:flex-start}.ai-m.me{background:#2f5bd3;align-self:flex-end}' +
    '.ai-m.err{background:#3a1d1d;color:#ffb4b4;align-self:flex-start}' +
    '#aiChips{display:flex;gap:8px;overflow-x:auto;padding:8px 16px}' +
    '#aiChips button{flex:none;background:#1a1f27;color:#e8eaed;border:1px solid #2d3540;border-radius:999px;padding:7px 12px;font-size:13px;cursor:pointer}' +
    '#aiForm{display:flex;gap:8px;padding:10px 16px 16px}' +
    '#aiForm input{flex:1;min-width:0;background:#1a1f27;border:1px solid #2d3540;border-radius:12px;color:#e8eaed;padding:10px 12px;font-size:14px}' +
    '#aiForm button,.ai-keybox button{background:#2f5bd3;color:#fff;border:0;border-radius:12px;padding:10px 14px;font-weight:600;cursor:pointer}' +
    '.ai-keybox{padding:16px;display:flex;flex-direction:column;gap:10px;font-size:14px}' +
    '.ai-keybox input{background:#1a1f27;border:1px solid #2d3540;border-radius:12px;color:#e8eaed;padding:10px 12px}' +
    '.ai-note{font-size:11px;color:#8b949e;padding:0 16px 8px}';
  document.head.appendChild(css);

  /* ---------- Guardar datos de cada pestaña que se ve ---------- */
  var cache = {}; var currentMatch = '';
  function activeTab() { var t = tabs && tabs.querySelector('.tab.active'); return t ? t.textContent.trim() : 'Resumen'; }
  function matchId() { return header.innerText.replace(/\s+/g, ' ').replace(/\d+'|\d+\s*-\s*\d+/g, '').trim(); }
  new MutationObserver(function () {
    var id = matchId();
    if (id !== currentMatch) { currentMatch = id; cache = {}; history = []; resetChat(); }
    var txt = body.innerText.trim();
    if (txt && !/No se han podido cargar|Cargando/i.test(txt)) cache[activeTab()] = txt.slice(0, 3000);
  }).observe(body, { childList: true, subtree: true, characterData: true });

  function matchContext() {
    var c = 'PARTIDO (cabecera de la app):\n' + header.innerText.trim() + '\n';
    Object.keys(cache).forEach(function (k) { c += '\n--- ' + k + ' ---\n' + cache[k] + '\n'; });
    return c;
  }

  /* ---------- Interfaz ---------- */
  var panel = sheet.querySelector('.sheet-panel');
  var fab = document.createElement('button');
  fab.type = 'button'; fab.id = 'aiFab'; fab.textContent = 'IA'; fab.setAttribute('aria-label', 'Abrir chat de IA');
  panel.appendChild(fab);

  var chat = document.createElement('div');
  chat.id = 'aiChat'; chat.hidden = true; chat.setAttribute('role', 'dialog'); chat.setAttribute('aria-label', 'Chat IA');
  chat.innerHTML =
    '<div class="ai-top"><div><div class="ai-title">Asistente IA</div><div class="ai-sub" id="aiSub"></div></div>' +
    '<button type="button" class="ai-x" id="aiClose" aria-label="Cerrar chat">✕</button></div>' +
    '<div id="aiMain"></div>';
  panel.appendChild(chat);

  var main = chat.querySelector('#aiMain');
  main.style.cssText = 'flex:1;display:flex;flex-direction:column;min-height:0';
  var history = [];

  function getKey() { try { return localStorage.getItem(KEY_STORE) || ''; } catch (e) { return ''; } }

  function showKeyBox() {
    main.innerHTML =
      '<form class="ai-keybox" id="aiKeyForm"><b>Pega tu clave de Google Gemini</b>' +
      '<span>Se guarda solo en este móvil. Consíguela gratis en aistudio.google.com → Get API key.</span>' +
      '<label for="aiKeyIn" class="ai-sub">Clave</label><input id="aiKeyIn" type="password" autocomplete="off" placeholder="AIza...">' +
      '<button type="submit">Guardar</button><span id="aiKeyMsg" aria-live="polite"></span></form>';
    main.querySelector('#aiKeyForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = main.querySelector('#aiKeyIn').value.trim();
      if (v.length < 20) { main.querySelector('#aiKeyMsg').textContent = 'Esa clave no parece válida.'; return; }
      try { localStorage.setItem(KEY_STORE, v); } catch (err) {}
      showChat();
    });
  }

  function showChat() {
    main.innerHTML =
      '<div id="aiMsgs" aria-live="polite"></div>' +
      '<div id="aiChips">' +
      ['Apuesta más segura', 'Apuesta más interesante', 'Combinada', 'Arriesgada', 'Análisis del partido', 'Cambiar clave']
        .map(function (t) { return '<button type="button">' + t + '</button>'; }).join('') + '</div>' +
      '<form id="aiForm"><input id="aiIn" type="text" placeholder="Pregunta sobre el partido..." aria-label="Tu pregunta" maxlength="500">' +
      '<button type="submit">Enviar</button></form>' +
      '<div class="ai-note">Solo orientativo. Ninguna apuesta es segura. +18, juega con responsabilidad.</div>';
    main.querySelector('#aiChips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.textContent === 'Cambiar clave') { try { localStorage.removeItem(KEY_STORE); } catch (err) {} showKeyBox(); return; }
      send(b.textContent);
    });
    main.querySelector('#aiForm').addEventListener('submit', function (e) {
      e.preventDefault(); var i = main.querySelector('#aiIn'); var v = i.value.trim(); if (!v) return; i.value = ''; send(v);
    });
    if (!history.length) addMsg('bot', 'Hola 👋 Conozco este partido. Pulsa un botón o pregúntame lo que quieras.');
    else history.forEach(function (h) { addMsg(h.role === 'user' ? 'me' : 'bot', h.parts[0].text.replace(/^\[CONTEXTO[\s\S]*?\]\n/, '')); });
  }

  function resetChat() { if (!chat.hidden) { getKey() ? showChat() : showKeyBox(); } }

  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^\s*[\*-]\s+/gm, '• '); }

  function addMsg(cls, text) {
    var box = main.querySelector('#aiMsgs'); if (!box) return null;
    var d = document.createElement('div'); d.className = 'ai-m ' + cls; d.innerHTML = fmt(text);
    box.appendChild(d); box.scrollTop = box.scrollHeight; return d;
  }

  var busy = false;
  function send(q) {
    if (busy) return; busy = true;
    addMsg('me', q);
    var wait = addMsg('bot', 'Pensando…');
    var userText = '[CONTEXTO ACTUALIZADO]\n' + matchContext() + ']\n' + q;
    var contents = history.concat([{ role: 'user', parts: [{ text: userText }] }]);
    ask(contents).then(function (ans) {
      history.push({ role: 'user', parts: [{ text: userText }] }, { role: 'model', parts: [{ text: ans }] });
      if (history.length > 16) history = history.slice(-16);
      wait.innerHTML = fmt(ans);
    }).catch(function (err) {
      wait.className = 'ai-m err'; wait.textContent = 'Error: ' + err.message;
    }).then(function () { busy = false; var b = main.querySelector('#aiMsgs'); if (b) b.scrollTop = b.scrollHeight; });
  }

  var SYSTEM =
    'Eres un analista de apuestas de fútbol dentro de la app "Fútbol Live". Responde SIEMPRE en español, claro y breve. ' +
    'Tienes los datos del partido que te da la app (marcador, minuto, estadísticas, alineaciones, clasificación). ' +
    'Si tienes búsqueda de Google, úsala para buscar forma reciente, lesiones, enfrentamientos previos y estadísticas en directo. ' +
    'Cuando pidan apuestas, da mercados concretos (ganador, doble oportunidad, más/menos goles, ambos marcan, córners, tarjetas, hándicap) ' +
    'con un nivel de riesgo (bajo/medio/alto) y una razón corta basada en datos. "Más segura" = mayor probabilidad; ' +
    '"Más interesante" = mejor relación riesgo/beneficio; "Combinada" = 2-3 selecciones compatibles; "Arriesgada" = cuota alta. ' +
    'Ten en cuenta si el partido ya está en juego o terminado. No inventes datos: si no sabes algo, dilo. ' +
    'Añade al final una línea corta recordando que nada es seguro.';

  function ask(contents) {
    var key = getKey();
    if (!key) { showKeyBox(); return Promise.reject(new Error('falta la clave')); }
    var i = 0;
    function attempt(withSearch) {
      var payload = { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: contents, generationConfig: { temperature: 0.6 } };
      if (withSearch) payload.tools = [{ google_search: {} }];
      return fetch('https://generativelanguage.googleapis.com/v1beta/models/' + MODELS[i] + ':generateContent?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, j: j }; }); })
        .then(function (res) {
          if (res.ok) {
            var c = res.j.candidates && res.j.candidates[0];
            var t = c && c.content && c.content.parts ? c.content.parts.map(function (p) { return p.text || ''; }).join('').trim() : '';
            if (!t) throw new Error('la IA no devolvió respuesta, prueba otra vez.');
            return t;
          }
          var msg = (res.j.error && res.j.error.message) || ('HTTP ' + res.status);
          if (res.status === 400 && /API key/i.test(msg)) throw new Error('clave no válida. Pulsa "Cambiar clave".');
          if (withSearch) return attempt(false);            // 1º: reintenta sin búsqueda de Google
          if (i < MODELS.length - 1) { i++; return attempt(false); } // 2º: prueba otro modelo
          if (res.status === 429) throw new Error('has llegado al límite gratis. Espera 1 minuto y reintenta.');
          throw new Error(msg);
        });
    }
    return attempt(true);
  }

  /* ---------- Abrir / cerrar ---------- */
  fab.addEventListener('click', function () {
    chat.hidden = false; fab.hidden = true;
    chat.querySelector('#aiSub').textContent = header.innerText.split('\n').filter(Boolean).slice(0, 6).join(' ').slice(0, 60);
    getKey() ? showChat() : showKeyBox();
  });
  chat.querySelector('#aiClose').addEventListener('click', function () { chat.hidden = true; fab.hidden = false; });
  sheet.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) { chat.hidden = true; fab.hidden = false; } });
})();
