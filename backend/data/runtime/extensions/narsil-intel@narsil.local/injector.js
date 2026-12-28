// NARSIL Intel Collector — injector.js
// Runs in MAIN world. Hooks XHR/fetch and extracts page-level data stores.
;(function () {
  'use strict'

  if (window.__narsil_injected) return
  window.__narsil_injected = true

  var _recentNetwork = []

  function _isReplayHost() {
    return /(^|\.)x\.com$/i.test(location.hostname) ||
      /(^|\.)twitter\.com$/i.test(location.hostname) ||
      /(^|\.)instagram\.com$/i.test(location.hostname) ||
      /(^|\.)discord\.com$/i.test(location.hostname) ||
      /(^|\.)linkedin\.com$/i.test(location.hostname) ||
      /(^|\.)youtube\.com$/i.test(location.hostname)
  }

  function _rememberNetwork(type, data) {
    if (!_isReplayHost()) return
    if (type !== 'XHR_RESPONSE' && type !== 'FETCH_RESPONSE' && type !== 'WS_MESSAGE') return
    if (!data || !data.body || typeof data.body !== 'object') return
    _recentNetwork.push({ type: type, data: data })
    while (_recentNetwork.length > 80) _recentNetwork.shift()
  }

  var _emit = function (type, data) {
    window.postMessage({ __narsil: true, type: type, data: data }, '*')
  }

  var _post = function (type, data) {
    _rememberNetwork(type, data)
    _emit(type, data)
  }

  // ── TikTok: parámetros de dispositivo de las peticiones de datos de la web ──
  // La web acompaña sus peticiones a /api/ con los datos del navegador. Se recuerdan los de la última
  // para ponerlos en las que el módulo pide desde aquí. Fuera de tiktok.com no se hace nada.
  var _TT_DISPOSITIVO = ['WebIdLastTime', 'app_language', 'app_name', 'browser_language', 'browser_name', 'browser_online',
    'browser_platform', 'browser_version', 'channel', 'cookie_enabled', 'data_collection_enabled', 'device_id',
    'device_platform', 'focus_state', 'history_len', 'is_fullscreen', 'is_page_visible', 'odinId', 'os', 'priority_region',
    'referer', 'region', 'root_referer', 'screen_height', 'screen_width', 'tz_name', 'user_is_login', 'verifyFp',
    'webcast_language']
  var _TT_RUTAS = ['/api/user/list/', '/api/post/item_list/']
  var _ttDispositivo = null

  function _esTikTok() { return /(^|\.)tiktok\.com$/i.test(location.hostname) }

  function _ttRecordar(url) {
    try {
      if (!_esTikTok()) return
      var u = new URL(String(url), location.href)
      if (u.origin !== location.origin || u.pathname.indexOf('/api/') !== 0) return
      if (u.searchParams.get('aid') !== '1988' || !u.searchParams.get('device_id')) return
      var p = {}
      _TT_DISPOSITIVO.forEach(function (k) { if (u.searchParams.has(k)) p[k] = u.searchParams.get(k) })
      _ttDispositivo = p
    } catch (_) {}
  }

  // Petición de datos a petición del módulo. Solo desde esta misma ventana y este mismo origen, solo en
  // tiktok.com, solo lectura y solo a las rutas de la lista. Va por el fetch vigente de la página.
  function _ttPedir(e) {
    var d = e.data
    if (!d || d.__narsil_cmd !== 'TIKTOK_PEDIR' || typeof d.id !== 'string' || typeof d.url !== 'string') return
    if (e.source !== window || e.origin !== location.origin || !_esTikTok()) return
    var u
    try { u = new URL(d.url, location.origin) } catch (_) { return }
    if (u.origin !== location.origin || _TT_RUTAS.indexOf(u.pathname) === -1) {
      _emit('TIKTOK_RESPUESTA', { id: d.id, error: 'ruta no admitida' })
      return
    }
    if (_ttDispositivo) {
      Object.keys(_ttDispositivo).forEach(function (k) { if (!u.searchParams.has(k)) u.searchParams.set(k, _ttDispositivo[k]) })
    }
    window.fetch(u.toString(), { method: 'GET', credentials: 'include' }).then(function (r) {
      return r.text().then(function (t) { _emit('TIKTOK_RESPUESTA', { id: d.id, status: r.status, texto: t }) })
    }).catch(function (err) {
      _emit('TIKTOK_RESPUESTA', { id: d.id, error: 'la petición ha fallado (' + (err && err.message) + ')' })
    })
  }
  window.addEventListener('message', _ttPedir)

  // ── XHR hook ──────────────────────────────────────────────────────────────
  var _open      = XMLHttpRequest.prototype.open
  var _send      = XMLHttpRequest.prototype.send
  var _setHeader = XMLHttpRequest.prototype.setRequestHeader
  var _xhrMeta   = new WeakMap()

  XMLHttpRequest.prototype.open = function (method, url) {
    _ttRecordar(url)
    _xhrMeta.set(this, { url: url, method: method, headers: {} })
    return _open.apply(this, arguments)
  }

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    var m = _xhrMeta.get(this)
    if (m) m.headers[name.toLowerCase()] = value
    return _setHeader.apply(this, arguments)
  }

  XMLHttpRequest.prototype.send = function () {
    var xhr = this
    xhr.addEventListener('load', function () {
      try {
        var ct = xhr.getResponseHeader('content-type') || ''
        if (!ct.includes('json') && !ct.includes('javascript')) return
        var json = JSON.parse(xhr.responseText)
        var m    = _xhrMeta.get(xhr) || {}
        _post('XHR_RESPONSE', { url: m.url || '', method: m.method || 'GET', status: xhr.status, body: json })
      } catch (_) {}
    })
    return _send.apply(this, arguments)
  }

  // ── Fetch hook ────────────────────────────────────────────────────────────
  var _fetch = window.fetch
  window.fetch = function (input, init) {
    var url    = typeof input === 'string' ? input : (input && input.url) || String(input)
    var method = (init && init.method || 'GET').toUpperCase()
    _ttRecordar(url)
    return _fetch.apply(this, arguments).then(function (res) {
      try {
        var ct = res.headers.get('content-type') || ''
        if (ct.includes('json') || ct.includes('javascript')) {
          res.clone().json().then(function (json) {
            _post('FETCH_RESPONSE', { url: url, method: method, status: res.status, body: json })
          }).catch(function () {})
        }
      } catch (_) {}
      return res
    })
  }

  // ── ct0 cookie accessor (Twitter) ─────────────────────────────────────────
  // Passive Discord gateway hook. Member lists are commonly delivered through
  // WebSocket events, so we forward only structural guild/member payloads.
  function _postDiscordGateway(url, event) {
    try {
      if (!/(^|\.)discord\.com$/i.test(location.hostname)) return
      if (!event || typeof event.data !== 'string') return
      if (event.data.length > 1500000) return
      var json = JSON.parse(event.data)
      var eventType = json && json.t
      if (['GUILD_MEMBER_LIST_UPDATE', 'GUILD_CREATE', 'READY', 'READY_SUPPLEMENTAL'].indexOf(eventType) === -1) return
      _post('WS_MESSAGE', { url: String(url || 'discord_gateway'), body: json })
    } catch (_) {}
  }

  try {
    var _WebSocket = window.WebSocket
    if (_WebSocket && !_WebSocket.__narsil_wrapped) {
      var NarsilWebSocket = function (url, protocols) {
        var ws = protocols !== undefined ? new _WebSocket(url, protocols) : new _WebSocket(url)
        try {
          ws.addEventListener('message', function (event) { _postDiscordGateway(url, event) })
        } catch (_) {}
        return ws
      }
      NarsilWebSocket.prototype = _WebSocket.prototype
      ;['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach(function (key) {
        try { NarsilWebSocket[key] = _WebSocket[key] } catch (_) {}
      })
      Object.defineProperty(NarsilWebSocket, '__narsil_wrapped', { value: true })
      window.WebSocket = NarsilWebSocket
    }
  } catch (_) {}

  Object.defineProperty(window, '__narsil_ct0', {
    get: function () {
      return document.cookie.split(';').reduce(function (acc, c) {
        var p = c.trim().split('=')
        return p[0] === 'ct0' ? decodeURIComponent(p[1] || '') : acc
      }, '')
    },
    configurable: true,
  })

  // ── Page-level data store extraction (Next.js, TikTok, YouTube, etc.) ──
  var PAGE_STORES = ['SIGI_STATE', '__NEXT_DATA__', '__UNIVERSAL_DATA__', '__UNIVERSAL_DATA_FOR_REHYDRATION__', 'ssrRenderData', 'INITIAL_STATE', 'ytInitialData', 'ytInitialPlayerResponse']

  function _extractPageData() {
    // Read window globals (Next.js, Instagram, etc.)
    var enviados = {}
    PAGE_STORES.forEach(function (key) {
      try {
        var data = window[key]
        if (data && typeof data === 'object') {
          // Un <script id="KEY"> también aparece como window[KEY]: es un nodo, no datos, y no se puede enviar.
          _post('PAGE_DATA', { key: key, data: data, href: location.href })
          enviados[key] = true
        }
      } catch (_) {}
    })
    // Some sites (TikTok: __UNIVERSAL_DATA_FOR_REHYDRATION__) embed the store as
    // <script id="KEY" type="application/json">…</script>, NOT as window globals.
    PAGE_STORES.forEach(function (key) {
      try {
        if (enviados[key]) return
        var el = document.getElementById(key)
        if (!el || el.tagName !== 'SCRIPT') return
        var txt = el.textContent || el.innerText || ''
        if (!txt.trim()) return
        var parsed = JSON.parse(txt)
        if (parsed && typeof parsed === 'object') {
          _post('PAGE_DATA', { key: key, data: parsed, href: location.href })
        }
      } catch (_) {}
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _extractPageData)
  } else {
    _extractPageData()
  }
  // Delayed re-fire so content.js (loaded at document_idle) doesn't miss it
  setTimeout(_extractPageData, 2500)

  // SPA navigation detection
  var _lastHref = location.href
  setInterval(function () {
    if (location.href !== _lastHref) {
      _lastHref = location.href
      setTimeout(_extractPageData, 1200)
    }
  }, 600)

  // Respond to on-demand requests from content.js
  window.addEventListener('message', function (e) {
    if (!e.data || e.data.__narsil_cmd !== 'EXTRACT_PAGE_DATA') return
    _extractPageData()
    if (_isReplayHost() && _recentNetwork.length) {
      _recentNetwork.forEach(function (entry) {
        _emit(entry.type, entry.data)
      })
    }
  })

  _post('INJECTOR_READY', { href: location.href })
})()
