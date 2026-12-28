// NARSIL Intel Collector — modules/tiktok.js
// TikTok: informe de cuenta, país de subida, informe de publicación, comentarios, listas de seguidores y
// seguidos y tabla de publicaciones.
//
// De dónde sale cada dato:
//   • Cuenta y publicación: del bloque JSON que TikTok incrusta en la página
//     (<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">, dentro de __DEFAULT_SCOPE__), leído como JSON.
//     Antes de usarlo se comprueba que es de la cuenta o de la publicación pedida; si no lo es, o la página
//     es un muro, no se rellena nada y el panel lo dice.
//   • País de subida: la página incrustada de la cuenta lista sus vídeos; de cada uno se lee `locationCreated`
//     en su propia página. Es el país desde el que se subió cada vídeo, no el de registro de la cuenta.
//   • Comentarios y respuestas: las rutas de datos de comentarios, paginadas.
//   • Seguidores, seguidos y publicaciones: las rutas de datos de la web, pedidas desde el contexto de la
//     página a través de injector.js. Si TikTok no las entrega, el panel dice la causa y queda el recorrido
//     del modal, que aprovecha lo que la página haya cargado por su cuenta.
// Nada se toma por «primera coincidencia» en el HTML y ninguna petición sale sin que el usuario pulse un botón.
// Las fechas se escriben en UTC.
'use strict'

// ── Funciones sin efectos: leen bloques y dan forma a los datos ───────────────
var NarsilTikTokDatos = {
  BLOQUE:     '__UNIVERSAL_DATA_FOR_REHYDRATION__',
  INCRUSTADA: '__FRONTITY_CONNECT_STATE__',

  // Texto JSON de un <script id="…"> dentro de un HTML → objeto, o null.
  script: function (html, id) {
    var m = new RegExp('<script[^>]*\\bid="' + id + '"[^>]*>([\\s\\S]*?)</script>').exec(html || '')
    if (!m) return null
    try { return JSON.parse(m[1]) } catch (_) { return null }
  },

  // HTML de una página de TikTok → su __DEFAULT_SCOPE__, o null.
  ambito: function (html) {
    var d = NarsilTikTokDatos.script(html, NarsilTikTokDatos.BLOQUE)
    return (d && d.__DEFAULT_SCOPE__) || null
  },

  // La barrera contra robots responde con 403 o con un HTML de desafío, sin datos.
  esMuro: function (status, html) {
    return status === 403 || /_wafchallengeid|SlardarWAF/.test(html || '')
  },

  // Ámbito + cuenta pedida → { user, stats } o { error }. Solo vale si el uniqueId es el pedido.
  cuenta: function (ambito, pedida) {
    var ud = ambito && ambito['webapp.user-detail']
    if (!ud) return { error: 'la página no trae datos de ninguna cuenta' }
    var info = ud.userInfo || {}
    var user = info.user
    if (!user || !user.uniqueId) {
      return { error: 'TikTok no da datos de @' + pedida + ': la cuenta no existe o no está disponible (código ' + ud.statusCode + ')' }
    }
    if (String(user.uniqueId).toLowerCase() !== String(pedida).toLowerCase()) {
      return { error: 'los datos de la página son de @' + user.uniqueId + ', no de @' + pedida }
    }
    return { user: user, stats: info.statsV2 || info.stats || {} }
  },

  // Ámbito + identificador pedido → { item } o { error }. Solo vale si el id es el pedido.
  publicacion: function (ambito, id) {
    var vd = ambito && ambito['webapp.video-detail']
    if (!vd) return { error: 'la página no trae datos de ninguna publicación' }
    var it = (vd.itemInfo || {}).itemStruct
    if (!it || !it.id) {
      return { error: 'TikTok no da datos de la publicación ' + id + ': no existe o no está disponible (código ' + vd.statusCode + ')' }
    }
    if (String(it.id) !== String(id)) return { error: 'los datos de la página son de la publicación ' + it.id + ', no de ' + id }
    return { item: it }
  },

  // Segundos Unix → 'AAAA-MM-DD HH:MM:SS UTC'.
  fecha: function (ts) {
    var n = Number(ts)
    if (!n) return ''
    return new Date(n * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
  },

  // Los 32 bits altos de un identificador de cuenta, publicación o comentario son su fecha en segundos Unix.
  // Solo se acepta entre 2014 y mañana.
  segundosDeId: function (id) {
    try {
      var s = Number(BigInt(String(id)) >> 32n)
      return (s >= 1388534400 && s <= Date.now() / 1000 + 86400) ? s : 0
    } catch (_) { return 0 }
  },

  correos: function (texto) {
    var m = String(texto || '').slice(0, 5000).match(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g) || []
    return m.filter(function (e, i) { return m.indexOf(e) === i })
  },

  siNo: function (v) { return v ? 'sí' : 'no' },

  // Los textos los escribe la cuenta investigada: sus saltos de línea se ven, pero no pueden abrir una línea
  // propia que parezca un dato del informe.
  enUnaLinea: function (l) { return String(l).replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ⏎ ') },

  // Líneas del informe de cuenta. `pais` es el resultado de paisDeSubida().
  lineasCuenta: function (user, stats, pais) {
    var D = NarsilTikTokDatos
    var l = ['👤 Nombre de usuario: @' + user.uniqueId]
    var put = function (rotulo, v) { if (v !== undefined && v !== null && v !== '') l.push(rotulo + ': ' + v) }
    put('📛 Nombre visible', user.nickname)
    put('📝 Bio', user.signature)
    put('🔗 Enlace externo', user.bioLink && user.bioLink.link)
    put('🖼️ Imagen de perfil', user.avatarLarger)
    put('👥 Seguidores', stats.followerCount)
    put('➡️ Siguiendo', stats.followingCount)
    put('❤️ Me gusta', stats.heartCount !== undefined ? stats.heartCount : stats.heart)
    put('🎬 Vídeos', stats.videoCount)
    put('🤝 Amigos', stats.friendCount)
    put('📧 Correos (de la bio)', D.correos(user.signature).join(', '))
    l.push('🌍 País de subida: ' + pais.texto)
    put('🗣️ Idioma del perfil', user.language)
    l.push('✔️ Verificado: ' + D.siNo(user.verified))
    l.push('🆔 ID interno TikTok: ' + user.id)
    put('🔑 secUid', user.secUid)
    var alta = Number(user.createTime) || 0
    if (alta) l.push('📅 Fecha de creación: ' + D.fecha(alta))
    else if (D.segundosDeId(user.id)) l.push('📅 Fecha de creación: ' + D.fecha(D.segundosDeId(user.id)) + ' (calculada del identificador)')
    else l.push('📅 Fecha de creación: no consta')
    l.push('🔄 Cambio de nombre visible: ' + (D.fecha(user.nickNameModifyTime) || 'no consta'))
    l.push('🔄 Cambio de nombre de usuario: ' + (D.fecha(user.uniqueIdModifyTime) || 'no consta'))
    l.push('🔒 Cuenta privada: ' + D.siNo(user.privateAccount || user.secret))
    var com = user.commerceUserInfo || {}
    l.push('🏢 Cuenta de empresa: ' + D.siNo(com.commerceUser) + (com.category ? ' (' + com.category + ')' : ''))
    l.push('🏛️ Organización: ' + D.siNo(user.isOrganization))
    l.push('🛒 Vendedor: ' + D.siNo(user.ttSeller))
    return l.map(D.enUnaLinea)
  },

  // Líneas del informe de publicación.
  lineasPublicacion: function (it, url) {
    var D = NarsilTikTokDatos
    var autor = it.author || {}
    var st = it.statsV2 || it.stats || {}
    var l = ['📹 Publicación ID: ' + it.id]
    var put = function (rotulo, v) { if (v !== undefined && v !== null && v !== '') l.push(rotulo + ': ' + v) }
    l.push('👤 Usuario: @' + (autor.uniqueId || '') + (autor.nickname ? ' (' + autor.nickname + ')' : ''))
    l.push('🔗 URL: ' + url)
    put('📝 Texto', it.desc)
    l.push('📆 Fecha de publicación: ' + (D.fecha(it.createTime) || 'no consta'))
    l.push('📍 País de subida: ' + (it.locationCreated || 'no consta'))
    put('🗣️ Idioma del texto', it.textLanguage)
    var cat = (it.diversificationLabels || []).filter(function (c, i, a) { return a.indexOf(c) === i })
    put('🏷️ Categorías', cat.join(', '))
    put('▶️ Reproducciones', st.playCount)
    put('❤️ Me gusta', st.diggCount)
    put('💬 Comentarios', st.commentCount)
    put('🔁 Compartidos', st.shareCount)
    put('🔖 Guardados', st.collectCount)
    put('♻️ Republicados', st.repostCount)
    var v = it.video || {}
    if (v.duration) l.push('⏱️ Duración: ' + v.duration + ' s')
    var m = it.music || {}
    if (m.title) l.push('🎵 Música: ' + m.title + (m.authorName ? ' — ' + m.authorName : '') + (m.original ? ' (original)' : ''))
    var pagada = []
    if (it.isAd) pagada.push('anuncio')
    if (it.adAuthorization) pagada.push('autorizada para anuncios')
    if (it.brandOrganicType) pagada.push('contenido de marca')
    if (it.BAInfo) pagada.push('marca: ' + (typeof it.BAInfo === 'string' ? it.BAInfo : JSON.stringify(it.BAInfo)))
    if (pagada.length) l.push('💰 Colaboración pagada: ' + pagada.join('; '))
    if (it.IsAigc || it.aigcLabelType || it.AIGCDescription) {
      l.push('🤖 Etiqueta de IA: sí' + (it.AIGCDescription ? ' (' + it.AIGCDescription + ')' : ''))
    }
    return l.map(D.enUnaLinea)
  },

  // HTML de /embed/@cuenta → { ids } (del más reciente al más antiguo) o { error }.
  incrustada: function (html, cuenta) {
    var d = NarsilTikTokDatos.script(html, NarsilTikTokDatos.INCRUSTADA)
    var datos = (d && d.source && d.source.data) || {}
    var clave = Object.keys(datos).filter(function (k) { return k.toLowerCase().indexOf('/embed/@') === 0 })[0]
    var e = clave && datos[clave]
    if (!e || !e.userInfo) return { error: 'la página incrustada no trae datos' }
    if (String(e.userInfo.uniqueId || '').toLowerCase() !== String(cuenta).toLowerCase()) {
      return { error: 'la página incrustada es de @' + e.userInfo.uniqueId + ', no de @' + cuenta }
    }
    var ids = (e.videoList || []).filter(function (v) {
      return v && v.id && !v.privateItem &&
        (!v.authorUniqueId || String(v.authorUniqueId).toLowerCase() === String(cuenta).toLowerCase())
    }).map(function (v) { return String(v.id) })
    // Los fijados van delante aunque sean antiguos: se ordena por identificador, que crece con la fecha.
    ids.sort(function (a, b) { return a.length !== b.length ? b.length - a.length : (a < b ? 1 : a > b ? -1 : 0) })
    return { ids: ids }
  },

  // Vídeos leídos [{ id, pais, ts }] → frase del reparto.
  textoPais: function (leidos) {
    var con = leidos.filter(function (v) { return v.pais })
    if (!con.length) return 'no consta (ninguno de los ' + leidos.length + ' vídeos leídos trae país de subida)'
    var cuenta = {}
    con.forEach(function (v) { cuenta[v.pais] = (cuenta[v.pais] || 0) + 1 })
    var paises = Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a] || (a < b ? -1 : 1) })
    var dias = con.map(function (v) { return NarsilTikTokDatos.fecha(v.ts).slice(0, 10) }).filter(Boolean).sort()
    var rango = dias.length ? ', del ' + dias[0] + ' al ' + dias[dias.length - 1] : ''
    var sinDato = leidos.length - con.length ? '; ' + (leidos.length - con.length) + ' sin dato' : ''
    if (paises.length === 1) {
      return paises[0] + ' (' + con.length + ' de ' + leidos.length + ' vídeos' + rango + sinDato + ')'
    }
    return paises.map(function (p) { return p + ' ' + cuenta[p] }).join(', ') +
      ' (de ' + leidos.length + ' vídeos' + rango + sinDato + ')'
  },

  // Comentario o respuesta de la ruta de datos → fila de la hoja.
  filaComentario: function (c, padre) {
    var D = NarsilTikTokDatos
    var u = c.user || {}
    var alta = D.segundosDeId(u.uid)
    return {
      'Tipo':                 padre ? 'respuesta' : 'comentario',
      'ID comentario':        c.cid,
      'Responde a (ID)':      padre ? padre.cid : '',
      'Responde a (usuario)': padre ? ((padre.user || {}).unique_id || '') : '',
      'Usuario':              u.unique_id || NarsilExport.missing('no consta'),
      'Nombre visible':       u.nickname || '',
      'ID usuario':           u.uid || '',
      'Alta de la cuenta (calculada, UTC)': alta ? D.fecha(alta) : NarsilExport.missing('no consta'),
      'Fecha (UTC)':          D.fecha(c.create_time),
      'Me gusta':             c.digg_count != null ? c.digg_count : '',
      'Respuestas':           padre ? '' : (c.reply_comment_total || 0),
      'Texto':                c.text || '',
    }
  },

  // Respuesta de una ruta de datos pedida desde la página → { datos } o { error } con la causa concreta.
  // `r` es { status, texto } o { error }; `sesion` dice si se ve sesión iniciada.
  datos: function (r, sesion) {
    if (!r || r.error) return { error: (r && r.error) || 'sin respuesta' }
    if (NarsilTikTokDatos.esMuro(r.status, r.texto)) return { error: 'muro de TikTok contra robots (HTTP ' + r.status + ')' }
    if (r.status !== 200) return { error: 'TikTok responde con estado HTTP ' + r.status }
    if (!r.texto) {
      return { error: 'respuesta vacía (0 bytes): TikTok no ha aceptado la petición' +
        (sesion ? ' aunque hay sesión iniciada' : '; no se ve sesión iniciada en TikTok, y sin ella no la entrega') }
    }
    var j = null
    try { j = JSON.parse(r.texto) } catch (_) {}
    if (!j || typeof j !== 'object') return { error: 'respuesta que no es JSON (' + r.texto.length + ' bytes)' }
    var codigo = j.statusCode != null ? j.statusCode : j.status_code
    if (Number(codigo) === 10222) return { error: 'la cuenta oculta esta lista (código 10222)', codigo: 10222 }
    if (codigo) return { error: 'TikTok responde con código de estado ' + codigo + (j.statusMsg || j.status_msg ? ' (' + (j.statusMsg || j.status_msg) + ')' : '') }
    return { datos: j }
  },

  // Elemento de la lista de seguidores o seguidos ({ user, stats }) → fila de la hoja.
  filaLista: function (e) {
    var D = NarsilTikTokDatos
    var u = e.user || {}, st = e.stats || {}
    var alta = D.segundosDeId(u.id)
    return {
      'ID':               u.id || NarsilExport.missing(),
      'Nickname':         u.nickname || NarsilExport.missing(),
      'Username':         u.uniqueId,
      'Perfil URL':       'https://www.tiktok.com/@' + u.uniqueId,
      'Create Time (UTC)': alta ? D.fecha(alta) + ' (calculada)' : NarsilExport.missing(),
      'Privada':          D.siNo(u.privateAccount || u.secret),
      'Verificada':       D.siNo(u.verified),
      'Seguidores':       st.followerCount != null ? st.followerCount : NarsilExport.missing(),
      'Vídeos':           st.videoCount != null ? st.videoCount : NarsilExport.missing(),
    }
  },

  // Publicación de una lista → fila de la tabla de publicaciones.
  filaPublicacion: function (it) {
    var D = NarsilTikTokDatos
    var st = it.statsV2 || it.stats || {}
    var autor = (it.author || {}).uniqueId || ''
    return {
      'Enlace':            'https://www.tiktok.com/@' + autor + '/video/' + it.id,
      'Fecha (UTC)':       D.fecha(it.createTime) || D.fecha(D.segundosDeId(it.id)),
      'País de subida':    it.locationCreated || NarsilExport.missing('no consta'),
      'Texto':             it.desc || '',
      'Reproducciones':    st.playCount != null ? st.playCount : '',
      'Me gusta':          st.diggCount != null ? st.diggCount : '',
      'Comentarios':       st.commentCount != null ? st.commentCount : '',
      'Compartidos':       st.shareCount != null ? st.shareCount : '',
      'Guardados':         st.collectCount != null ? st.collectCount : '',
      'Duración (s)':      (it.video || {}).duration != null ? (it.video || {}).duration : '',
      'Fijada':            D.siNo(it.isPinnedItem),
    }
  },

  // Cuenta leída de su bloque → fila de la hoja de seguidores o seguidos.
  filaCuenta: function (user, stats) {
    var D = NarsilTikTokDatos
    var alta = Number(user.createTime) || D.segundosDeId(user.id)
    return {
      'ID':               user.id,
      'Nickname':         user.nickname || NarsilExport.missing(),
      'Username':         user.uniqueId,
      'Perfil URL':       'https://www.tiktok.com/@' + user.uniqueId,
      'Language':         user.language || NarsilExport.missing(),
      'Create Time (UTC)':      alta ? D.fecha(alta) : NarsilExport.missing(),
      'Nick Modify Time (UTC)': D.fecha(user.nickNameModifyTime) || NarsilExport.missing(),
      'Privada':          D.siNo(user.privateAccount || user.secret),
      'Verificada':       D.siNo(user.verified),
      'Seguidores':       stats.followerCount != null ? stats.followerCount : NarsilExport.missing(),
      'Vídeos':           stats.videoCount != null ? stats.videoCount : NarsilExport.missing(),
    }
  },
}

NarsilModules.tiktok = {
  network:    'tiktok',
  collected:  [],    // buffer mínimo para los contadores del panel
  _seen:      {},
  _modalOpen: false, // hay un modal con lista de cuentas abierto
  _tarea:     '',    // tarea larga en curso: 'pais', 'comentarios' o 'lista'
  _parar:     false, // el usuario ha pulsado «Parar»
  _cuentas:   {},    // cuentas vistas por la captura pasiva, por uniqueId en minúsculas
  _enLista:   {},    // elementos de listas de seguidores o seguidos que la página ha cargado, por uniqueId en minúsculas
  _publicaciones: {}, // publicaciones que la página ha cargado, por id
  _ultimaLista: null, // { nombre, filas } de la última lista exportada, para ampliarla
  _pausas:    { pais: 3000, comentarios: 1500, cuentas: 2000, listas: 1500, reintento: 5000, pagina: 30000 },

  // ── Tipo de página ──────────────────────────────────────────────────────────
  getPageType: function () {
    var p = location.pathname
    if (/^\/@[^/]+\/(video|photo)\/\d+/.test(p)) return 'video'
    if (/^\/@[^/]+\/?$/.test(p))                 return 'profile'
    return 'other'
  },

  // ── Botones del panel, según la página ──────────────────────────────────────
  getActions: function () {
    var type = this.getPageType()
    var a    = []
    if (this._tarea) return [{ id: 'stop', label: '■ Parar (' + this._tarea + ' en curso)' }]
    if (type === 'profile') {
      a.push({ id: 'profile', label: '⊕ Reporte del perfil (TXT)' })
      a.push({ id: 'country', label: '⊕ País de subida' })
      a.push({ id: 'followers', label: '⊕ Seguidores (XLSX)' })
      a.push({ id: 'following', label: '⊕ Seguidos (XLSX)' })
      a.push({ id: 'posts',     label: '⊕ Publicaciones (XLSX)' })
    } else if (type === 'video') {
      a.push({ id: 'post',     label: '⊕ Datos de la publicación (TXT)' })
      a.push({ id: 'comments', label: '⊕ Comentarios y respuestas (XLSX)' })
    }
    if (this._modalOpen) a.push({ id: 'scrape', label: '⊕ Iniciar scraping → XLSX' })
    if (this._ultimaLista) {
      // Seis peticiones por cuenta con sus pausas: unos 25 s cada una.
      var min = Math.max(1, Math.round(this._ultimaLista.filas.length * 25 / 60))
      a.push({ id: 'extend', label: '⊕ Ampliar lista con país de subida (' + this._ultimaLista.filas.length + ' cuentas, unos ' + min + ' min)' })
    }
    return a
  },

  runAction: function (id) {
    switch (id) {
      case 'profile':  this._actionProfile();  break
      case 'country':  this._actionCountry();  break
      case 'post':     this._actionPost();     break
      case 'comments': this._actionComments(); break
      case 'scrape':   this._actionScrape();   break
      case 'followers': this._actionList(67, 'seguidores'); break
      case 'following': this._actionList(21, 'seguidos');   break
      case 'posts':     this._actionPosts();   break
      case 'extend':    this._actionExtend();  break
      case 'stop':
        this._parar = true
        this._log('TikTok: parando…')
        break
    }
  },

  // ── Panel ───────────────────────────────────────────────────────────────────
  stats: function () {
    var p = 0, po = 0, c = 0
    this.collected.forEach(function (i) {
      if (i._type === 'profile') p++
      else if (i._type === 'post') po++
      else if (i._type === 'contact') c++
    })
    return { profiles: p, posts: po, contacts: c }
  },
  getItems: function () { return this.collected },
  clear: function () {
    this.collected = []; this._seen = {}; this._cuentas = {}
    this._enLista = {}; this._publicaciones = {}; this._ultimaLista = null
    NarsilPanel && NarsilPanel.refreshActions && NarsilPanel.refreshActions()
  },
  _log: function (msg, type) { NarsilPanel && NarsilPanel.log(msg, type) },
  _empezar: function (tarea) {
    if (this._tarea) { this._log('TikTok: ya hay una tarea en curso (' + this._tarea + ').', 'err'); return false }
    this._tarea = tarea; this._parar = false
    NarsilPanel && NarsilPanel.refreshActions && NarsilPanel.refreshActions()
    return true
  },
  _terminar: function () {
    this._tarea = ''; this._parar = false
    NarsilPanel && NarsilPanel.refreshActions && NarsilPanel.refreshActions()
  },
  _espera: function (ms) { return new Promise(function (r) { setTimeout(r, ms) }) },

  // ── Lectura de páginas ──────────────────────────────────────────────────────
  // Bloque incrustado del documento abierto → ámbito, o null.
  _ambitoDelDocumento: function () {
    try {
      var el = document.getElementById(NarsilTikTokDatos.BLOQUE)
      var d  = el && JSON.parse(el.textContent || '')
      return (d && d.__DEFAULT_SCOPE__) || null
    } catch (_) { return null }
  },

  // Pide una página → { ambito, html, status } o { error }.
  _pedirPagina: function (url, credenciales) {
    return fetch(url, { credentials: credenciales }).then(function (r) {
      return r.text().then(function (html) {
        if (NarsilTikTokDatos.esMuro(r.status, html)) {
          return { status: r.status, html: html, error: 'TikTok ha respondido con su barrera contra robots (HTTP ' + r.status + ')' }
        }
        return { status: r.status, html: html, ambito: NarsilTikTokDatos.ambito(html) }
      })
    }).catch(function (e) { return { error: 'la petición ha fallado (' + e.message + ')' } })
  },

  // Datos de una cuenta: documento abierto → captura pasiva → petición de su página. Siempre comprobando el uniqueId.
  _leerCuenta: function (usuario) {
    var D = NarsilTikTokDatos
    var r = D.cuenta(this._ambitoDelDocumento(), usuario)
    if (!r.error) return Promise.resolve(r)
    var vista = this._cuentas[String(usuario).toLowerCase()]
    if (vista) return Promise.resolve(vista)
    return this._pedirPagina('https://www.tiktok.com/@' + usuario, 'include').then(function (p) {
      if (p.error) return { error: p.error }
      return D.cuenta(p.ambito, usuario)
    })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // País de subida de los últimos vídeos de una cuenta
  // ══════════════════════════════════════════════════════════════════════════════
  // Devuelve { texto, leidos, motivo }. `texto` empieza por «no consta» cuando no hay dato.
  // Sin cookies. Lee 5 vídeos; si no coinciden, hasta 8.
  _paisDeSubida: function (cuenta) {
    var self = this, D = NarsilTikTokDatos
    var no = function (motivo, leidos) {
      return { texto: 'no consta (' + motivo + ')', motivo: motivo, leidos: leidos || [] }
    }
    return self._pedirPagina('https://www.tiktok.com/embed/@' + cuenta, 'omit').then(function (p) {
      if (p.error) return no(p.error)
      if (p.status !== 200) return no('la página incrustada de la cuenta responde HTTP ' + p.status)
      var inc = D.incrustada(p.html, cuenta)
      if (inc.error) return no(inc.error)
      if (!inc.ids.length) return no('la página incrustada de la cuenta no lista ningún vídeo')

      var leidos = []
      var basta = function () {
        if (leidos.length < 5) return false
        var paises = {}
        leidos.forEach(function (v) { if (v.pais) paises[v.pais] = 1 })
        return Object.keys(paises).length <= 1 && leidos.every(function (v) { return v.pais })
      }
      var siguiente = function (i) {
        if (i >= inc.ids.length || i >= 8 || basta() || self._parar) return Promise.resolve()
        var id = inc.ids[i]
        self._log('TikTok: país de subida, vídeo ' + (i + 1) + '…')
        return self._espera(self._pausas.pais).then(function () {
          return self._pedirPagina('https://www.tiktok.com/@' + cuenta + '/video/' + id, 'omit')
        }).then(function (v) {
          var pub = v.error ? { error: v.error } : D.publicacion(v.ambito, id)
          var it  = pub.item
          var deLaCuenta = it && String((it.author || {}).uniqueId || '').toLowerCase() === String(cuenta).toLowerCase()
          leidos.push({
            id:    id,
            pais:  (deLaCuenta && it.locationCreated) || '',
            ts:    (it && Number(it.createTime)) || D.segundosDeId(id),
            error: pub.error || (it && !deLaCuenta ? 'la publicación es de otra cuenta' : ''),
          })
          return siguiente(i + 1)
        })
      }
      return siguiente(0).then(function () {
        var texto = D.textoPais(leidos)
        if (self._parar) texto += ' [lectura parada por el usuario]'
        return { texto: texto, leidos: leidos, motivo: texto.indexOf('no consta') === 0 ? texto : '' }
      })
    })
  },

  _actionCountry: function () {
    var self    = this
    var usuario = (location.pathname.match(/^\/@([^/?#]+)/) || [])[1]
    if (!usuario) { self._log('TikTok: navega a un perfil primero.', 'err'); return Promise.resolve() }
    if (!self._empezar('país de subida')) return Promise.resolve()
    self._log('TikTok: leyendo el país de subida de los últimos vídeos de @' + usuario + '…')
    return self._paisDeSubida(usuario).then(function (pais) {
      self._log('🌍 @' + usuario + ' — país de subida: ' + pais.texto, pais.motivo ? 'err' : 'ok')
    }).catch(function (e) {
      self._log('TikTok: error al leer el país de subida — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // Informe de la cuenta (TXT)
  // ══════════════════════════════════════════════════════════════════════════════
  _actionProfile: function () {
    var self    = this
    var usuario = (location.pathname.match(/^\/@([^/?#]+)/) || [])[1]
    if (!usuario) { self._log('TikTok: navega a un perfil primero.', 'err'); return Promise.resolve() }
    if (!self._empezar('informe')) return Promise.resolve()
    self._log('TikTok: generando reporte de @' + usuario + '…')

    return self._leerCuenta(usuario).then(function (c) {
      if (c.error) {
        self._log('TikTok: no se genera el informe — ' + c.error + '.', 'err')
        return
      }
      return self._paisDeSubida(c.user.uniqueId).then(function (pais) {
        var lineas = NarsilTikTokDatos.lineasCuenta(c.user, c.stats, pais)
        self._sendDownload(c.user.uniqueId + '_tiktok_profile.txt', lineas.join('\n'), 'text/plain;charset=utf-8')
        if (pais.motivo) {
          self._log('TikTok: reporte de @' + c.user.uniqueId + ' descargado SIN país de subida: ' + pais.texto + '.', 'err')
        } else {
          self._log('TikTok: reporte de @' + c.user.uniqueId + ' descargado.', 'ok')
        }
      })
    }).catch(function (e) {
      self._log('TikTok: error al generar reporte — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // Informe de la publicación (TXT)
  // ══════════════════════════════════════════════════════════════════════════════
  _idDePublicacion: function () {
    return (location.pathname.match(/\/(?:video|photo)\/(\d+)/) || [])[1] || ''
  },

  _actionPost: function () {
    var self = this, D = NarsilTikTokDatos
    var url  = location.origin + location.pathname
    var id   = self._idDePublicacion()
    if (!id) { self._log('TikTok: navega a una publicación primero.', 'err'); return Promise.resolve() }
    self._log('TikTok: extrayendo publicación ' + id + '…')

    var r = D.publicacion(self._ambitoDelDocumento(), id)
    var leer = !r.error ? Promise.resolve(r) : self._pedirPagina(url, 'include').then(function (p) {
      return p.error ? { error: p.error } : D.publicacion(p.ambito, id)
    })
    return leer.then(function (pub) {
      if (pub.error) {
        self._log('TikTok: no se genera el informe — ' + pub.error + '.', 'err')
        return
      }
      self._sendDownload(id + '_post.txt', D.lineasPublicacion(pub.item, url).join('\n'), 'text/plain;charset=utf-8')
      self._log('TikTok: publicación ' + id + ' descargada.', 'ok')
    }).catch(function (e) {
      self._log('TikTok: error al extraer publicación — ' + e.message, 'err')
    })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // Comentarios y respuestas (XLSX)
  // ══════════════════════════════════════════════════════════════════════════════
  // Pide una página de datos → objeto JSON, o { error }. Un reintento si llega vacía o con rechazo.
  _pedirDatos: function (url, reintento) {
    var self = this
    return fetch(url, { headers: { accept: 'application/json' }, credentials: 'include' }).then(function (r) {
      return r.text().then(function (t) {
        var j = null
        try { j = JSON.parse(t) } catch (_) {}
        if (r.status === 200 && j && !j.status_code) return j
        if (!reintento) {
          return self._espera(self._pausas.reintento).then(function () { return self._pedirDatos(url, true) })
        }
        return { error: 'TikTok no responde con datos (HTTP ' + r.status + (j && j.status_code ? ', código ' + j.status_code : ', ' + t.length + ' bytes') + ')' }
      })
    }).catch(function (e) { return { error: 'la petición ha fallado (' + e.message + ')' } })
  },

  _actionComments: function () {
    var self = this, D = NarsilTikTokDatos
    var id   = self._idDePublicacion()
    if (!id) { self._log('TikTok: navega a una publicación primero.', 'err'); return Promise.resolve() }
    if (!self._empezar('comentarios')) return Promise.resolve()
    self._log('TikTok: leyendo comentarios de ' + id + '…')

    var base = 'https://www.tiktok.com/api/comment/list/'
    var filas = [], vistos = {}, padres = []
    var total = null, corte = ''

    var pagina = function (cursor) {
      if (self._parar) { corte = 'parado por el usuario'; return Promise.resolve() }
      return self._pedirDatos(base + '?aid=1988&count=50&cursor=' + cursor + '&aweme_id=' + id).then(function (j) {
        if (j.error) { corte = j.error; return }
        if (j.total != null) total = j.total
        var nuevos = 0
        ;(j.comments || []).forEach(function (c) {
          if (!c || !c.cid || vistos[c.cid]) return
          vistos[c.cid] = true; nuevos++
          filas.push(D.filaComentario(c, null))
          if (c.reply_comment_total > 0) padres.push(c)
        })
        self._log('TikTok: ' + filas.length + ' comentarios' + (total != null ? ' (TikTok anuncia ' + total + ' con respuestas)' : '') + '…')
        if (!j.has_more || !nuevos || j.cursor == null || String(j.cursor) === String(cursor)) return
        return self._espera(self._pausas.comentarios).then(function () { return pagina(j.cursor) })
      })
    }

    var respuestas = function (i, cursor, llevadas) {
      if (i >= padres.length || corte) return Promise.resolve()
      if (self._parar) { corte = 'parado por el usuario'; return Promise.resolve() }
      var padre = padres[i]
      var url = base + 'reply/?aid=1988&count=50&cursor=' + cursor + '&comment_id=' + padre.cid + '&item_id=' + id
      return self._espera(self._pausas.comentarios).then(function () { return self._pedirDatos(url) }).then(function (j) {
        if (j.error) { corte = j.error; return }
        var nuevos = 0
        ;(j.comments || []).forEach(function (c) {
          if (!c || !c.cid || vistos[c.cid]) return
          vistos[c.cid] = true; nuevos++
          filas.push(D.filaComentario(c, padre))
        })
        llevadas += nuevos
        if (i % 10 === 0) self._log('TikTok: respuestas, hilo ' + (i + 1) + ' de ' + padres.length + ' (' + filas.length + ' filas)…')
        if (j.has_more && nuevos && llevadas < padre.reply_comment_total) return respuestas(i, cursor + (j.comments || []).length, llevadas)
        return respuestas(i + 1, 0, 0)
      })
    }

    return pagina(0).then(function () { return respuestas(0, 0, 0) }).then(function () {
      if (!filas.length) {
        self._log('TikTok: no se han obtenido comentarios' + (corte ? ' — ' + corte : '') + '. No se genera fichero.', 'err')
        return
      }
      var bytes = NarsilExport.toXLSX(filas)
      self._sendDownloadBinary(id + '_comentarios.xlsx', NarsilExport.uint8ToBase64(bytes),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      var cuantos = filas.length + ' de ' + (total != null ? total : '?') + ' comentarios y respuestas'
      if (corte) self._log('TikTok: lista INCOMPLETA (' + corte + '): exportados ' + cuantos + '.', 'err')
      else self._log('TikTok: exportados ' + cuantos + '.', 'ok')
    }).catch(function (e) {
      self._log('TikTok: error al leer comentarios — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // Rutas de datos de la web, pedidas desde el contexto de la página
  // ══════════════════════════════════════════════════════════════════════════════
  // injector.js hace la petición con el fetch vigente de la página y devuelve { status, texto }.
  _pedirEnPagina: function (url) {
    var self = this
    return new Promise(function (resolve) {
      var id = 'tt-' + Date.now() + '-' + Math.random().toString(36).slice(2)
      var fin = function (r) { window.removeEventListener('message', oir); clearTimeout(plazo); resolve(r) }
      var oir = function (e) {
        var d = e.data
        if (e.source !== window || !d || !d.__narsil || d.type !== 'TIKTOK_RESPUESTA' || !d.data || d.data.id !== id) return
        fin(d.data.error ? { error: d.data.error } : { status: d.data.status, texto: d.data.texto || '' })
      }
      var plazo = setTimeout(function () {
        fin({ error: 'el script de página de la extensión no contesta (recarga la página)' })
      }, self._pausas.pagina)
      window.addEventListener('message', oir)
      window.postMessage({ __narsil_cmd: 'TIKTOK_PEDIR', id: id, url: url }, location.origin)
    })
  },

  // ¿Se ve sesión iniciada en TikTok? Con sesión, el contexto de la página trae al usuario que navega.
  _haySesion: function () {
    var ctx = (this._ambitoDelDocumento() || {})['webapp.app-context'] || {}
    return !!(ctx.user && (ctx.user.uid || ctx.user.uniqueId || ctx.user.secUid))
  },

  _exportar: function (nombre, filas) {
    var ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    this._sendDownloadBinary(nombre + '_' + ts + '.xlsx', NarsilExport.uint8ToBase64(NarsilExport.toXLSX(filas)),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  },

  // ── Seguidores (scene 67) o seguidos (scene 21) por la ruta de datos ─────────
  _actionList: function (scene, nombre) {
    var self = this, D = NarsilTikTokDatos
    var usuario = (location.pathname.match(/^\/@([^/?#]+)/) || [])[1]
    if (!usuario) { self._log('TikTok: navega a un perfil primero.', 'err'); return Promise.resolve() }
    if (!self._empezar(nombre)) return Promise.resolve()
    self._log('TikTok: pidiendo la lista de ' + nombre + ' de @' + usuario + '…')
    var alModal = ' Abre la lista de ' + nombre + ' en la página y pulsa «Iniciar scraping»: recorre el modal.'

    return self._leerCuenta(usuario).then(function (c) {
      if (c.error) { self._log('TikTok: no se puede pedir la lista — ' + c.error + '.', 'err'); return }
      if (!c.user.secUid) { self._log('TikTok: no se puede pedir la lista — la cuenta no trae secUid.', 'err'); return }
      var base = 'https://www.tiktok.com/api/user/list/?aid=1988&count=30&scene=' + scene + '&secUid=' + encodeURIComponent(c.user.secUid)
      var filas = [], vistos = {}, total = null, corte = ''

      // Se avanza con el cursor en minCursor; si una página no trae a nadie nuevo, se repite en maxCursor.
      var pagina = function (cursor, enMax, n) {
        if (self._parar) { corte = 'parado por el usuario'; return Promise.resolve() }
        if (n >= 400) { corte = 'tope de 400 páginas'; return Promise.resolve() }
        var url = base + (enMax ? '&minCursor=0&maxCursor=' + cursor : '&minCursor=' + cursor + '&maxCursor=0')
        return self._pedirEnPagina(url).then(function (r) {
          var d = D.datos(r, self._haySesion())
          if (d.error) { corte = d.error; return }
          var j = d.datos
          if (j.total != null) total = j.total
          var nuevos = 0
          ;(j.userList || []).forEach(function (e) {
            var u = e && e.user
            if (!u || !u.uniqueId || vistos[u.uniqueId]) return
            vistos[u.uniqueId] = true; nuevos++
            filas.push(D.filaLista(e))
            self._add({ _type: 'contact', username: u.uniqueId })
          })
          self._log('TikTok: ' + filas.length + (total != null ? ' de ' + total : '') + ' ' + nombre + '…')
          var sig = Number(j.minCursor) || Number(j.maxCursor) || 0
          if (!j.hasMore || !sig) return
          if (!nuevos) {
            if (enMax) { corte = 'TikTok ha dejado de entregar cuentas nuevas'; return }
            return self._espera(self._pausas.listas).then(function () { return pagina(cursor, true, n + 1) })
          }
          if (String(sig) === String(cursor)) { corte = 'TikTok repite el mismo cursor'; return }
          return self._espera(self._pausas.listas).then(function () { return pagina(sig, false, n + 1) })
        })
      }

      return pagina(0, false, 0).then(function () {
        if (!filas.length) {
          self._log('TikTok: la lista de ' + nombre + ' no se ha obtenido — ' + (corte || 'TikTok la devuelve sin cuentas') + '.' + alModal, 'err')
          return
        }
        self._exportar('tiktok_' + c.user.uniqueId + '_' + nombre, filas)
        self._ultimaLista = { nombre: 'tiktok_' + c.user.uniqueId + '_' + nombre, filas: filas }
        var cuantos = filas.length + (total != null ? ' de ' + total : '') + ' ' + nombre
        if (corte) self._log('TikTok: lista PARCIAL (' + corte + '): exportados ' + cuantos + '.', 'err')
        else if (total != null && filas.length < total) self._log('TikTok: lista PARCIAL (TikTok no entrega más): exportados ' + cuantos + '.', 'err')
        else self._log('TikTok: exportados ' + cuantos + '.', 'ok')
      })
    }).catch(function (e) {
      self._log('TikTok: error al pedir la lista — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ── Ampliar la última lista exportada con el país de subida de cada cuenta ───
  _actionExtend: function () {
    var self = this
    var lista = self._ultimaLista
    if (!lista) return Promise.resolve()
    if (!self._empezar('ampliación')) return Promise.resolve()
    var hechas = 0
    var siguiente = function (i) {
      if (i >= lista.filas.length || self._parar) return Promise.resolve()
      var fila = lista.filas[i]
      self._log('TikTok: país de subida de @' + fila['Username'] + ' (' + (i + 1) + '/' + lista.filas.length + ')…')
      return self._paisDeSubida(fila['Username']).then(function (pais) {
        fila['País de subida'] = pais.motivo ? NarsilExport.missing(pais.texto) : pais.texto
        hechas++
        return self._espera(self._pausas.pais)
      }).then(function () { return siguiente(i + 1) })
    }
    return siguiente(0).then(function () {
      self._exportar(lista.nombre + '_con_pais', lista.filas)
      if (hechas < lista.filas.length) self._log('TikTok: ampliación PARCIAL: ' + hechas + ' de ' + lista.filas.length + ' cuentas.', 'err')
      else self._log('TikTok: lista ampliada con el país de subida de ' + hechas + ' cuentas.', 'ok')
    }).catch(function (e) {
      self._log('TikTok: error al ampliar la lista — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ── Publicaciones de la cuenta en tabla ──────────────────────────────────────
  _actionPosts: function () {
    var self = this, D = NarsilTikTokDatos
    var usuario = (location.pathname.match(/^\/@([^/?#]+)/) || [])[1]
    if (!usuario) { self._log('TikTok: navega a un perfil primero.', 'err'); return Promise.resolve() }
    if (!self._empezar('publicaciones')) return Promise.resolve()
    self._log('TikTok: pidiendo las publicaciones de @' + usuario + '…')

    return self._leerCuenta(usuario).then(function (c) {
      if (c.error) { self._log('TikTok: no se pueden pedir las publicaciones — ' + c.error + '.', 'err'); return }
      var cuenta = String(c.user.uniqueId).toLowerCase()
      var base = 'https://www.tiktok.com/api/post/item_list/?aid=1988&count=16&coverFormat=2&needPinnedItemIds=true' +
        '&post_item_list_request_type=0&secUid=' + encodeURIComponent(c.user.secUid || '')
      var items = {}, corte = ''
      var guardar = function (it) {
        if (!it || !it.id || items[it.id]) return 0
        if (String((it.author || {}).uniqueId || '').toLowerCase() !== cuenta) return 0
        items[it.id] = it
        return 1
      }
      var pagina = function (cursor, n) {
        if (self._parar) { corte = 'parado por el usuario'; return Promise.resolve() }
        if (n >= 400) { corte = 'tope de 400 páginas'; return Promise.resolve() }
        return self._pedirEnPagina(base + '&cursor=' + cursor).then(function (r) {
          var d = D.datos(r, self._haySesion())
          if (d.error) { corte = d.error; return }
          var nuevos = 0
          ;(d.datos.itemList || []).forEach(function (it) { nuevos += guardar(it) })
          self._log('TikTok: ' + Object.keys(items).length + ' publicaciones…')
          if (!d.datos.hasMore || !nuevos || d.datos.cursor == null || String(d.datos.cursor) === String(cursor)) return
          return self._espera(self._pausas.listas).then(function () { return pagina(d.datos.cursor, n + 1) })
        })
      }
      return pagina(0, 0).then(function () {
        var pedidas = Object.keys(items).length
        // Lo que la página haya cargado por su cuenta también vale.
        Object.keys(self._publicaciones).forEach(function (id) { guardar(self._publicaciones[id]) })
        var ids = Object.keys(items).sort(function (a, b) { return a.length !== b.length ? b.length - a.length : (a < b ? 1 : -1) })
        if (!ids.length) {
          self._log('TikTok: las publicaciones no se han obtenido — ' + (corte || 'TikTok devuelve la lista sin publicaciones') +
            '. Baja por la rejilla del perfil para que la página las cargue y vuelve a pulsar.', 'err')
          return
        }
        self._exportar('tiktok_' + c.user.uniqueId + '_publicaciones', ids.map(function (id) { return D.filaPublicacion(items[id]) }))
        var total = (c.stats || {}).videoCount
        var cuantas = ids.length + (total != null ? ' de ' + total : '') + ' publicaciones'
        if (corte) {
          self._log('TikTok: tabla PARCIAL (' + corte + '): exportadas ' + cuantas +
            (pedidas < ids.length ? ', ' + (ids.length - pedidas) + ' de ellas de lo que la página había cargado' : '') + '.', 'err')
        } else self._log('TikTok: exportadas ' + cuantas + '.', 'ok')
      })
    }).catch(function (e) {
      self._log('TikTok: error al pedir las publicaciones — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // ══════════════════════════════════════════════════════════════════════════════
  // Lista de seguidores o seguidos, recorriendo el modal abierto (XLSX)
  // Lo que la página haya cargado de cada cuenta al desplazar la lista se usa tal cual; solo se pide
  // la página de las cuentas de las que no haya llegado nada.
  // ══════════════════════════════════════════════════════════════════════════════
  _actionScrape: function () {
    var self = this
    var contenedor = this._findFollowListContainer()
    if (!contenedor) {
      self._log('TikTok: no se encontró el modal. Ábrelo y vuelve a pulsar.', 'err')
      return Promise.resolve()
    }
    if (!self._empezar('lista')) return Promise.resolve()
    self._log('TikTok: scraping iniciado, desplazando lista…')

    var resultados = [], sinDatos = 0
    return this._scrollHastaElFinal(contenedor).then(function () {
      var seen = {}, usuarios = []
      contenedor.querySelectorAll('a[href^="/@"]').forEach(function (a) {
        var u = (a.href.split('/@')[1] || '').split('?')[0].split('/')[0]
        if (u && !seen[u]) { seen[u] = true; usuarios.push(u) }
      })
      if (!usuarios.length) {
        self._log('TikTok: no se encontraron usuarios en el modal.', 'err')
        return
      }
      self._log('TikTok: ' + usuarios.length + ' usuarios encontrados. Extrayendo datos…')

      var siguiente = function (i) {
        // Las que ya cargó la página, en bucle: con listas largas, una llamada por cuenta desborda la pila.
        var cargada
        while (i < usuarios.length && !self._parar && (cargada = self._enLista[usuarios[i].toLowerCase()])) {
          resultados.push(NarsilTikTokDatos.filaLista(cargada))
          self._add({ _type: 'contact', username: usuarios[i] })
          i++
        }
        if (i >= usuarios.length || self._parar) return Promise.resolve(i)
        self._log('TikTok: extrayendo @' + usuarios[i] + ' (' + (i + 1) + '/' + usuarios.length + ')…')
        return self._filaDeCuenta(usuarios[i]).then(function (fila) {
          if (fila['ID'] && !fila['ID'].__narsilMissing) self._add({ _type: 'contact', username: usuarios[i] })
          else sinDatos++
          resultados.push(fila)
          return self._espera(self._pausas.cuentas)
        }).then(function () { return siguiente(i + 1) })
      }
      return siguiente(0).then(function (hechos) {
        self._exportar('tiktok_scrape', resultados)
        self._ultimaLista = { nombre: 'tiktok_scrape', filas: resultados.filter(function (f) { return f['ID'] && !f['ID'].__narsilMissing }) }
        var resumen = resultados.length + ' de ' + usuarios.length + ' usuarios exportados' + (sinDatos ? ', ' + sinDatos + ' sin datos' : '')
        if (hechos < usuarios.length || sinDatos) self._log('TikTok: lista INCOMPLETA: ' + resumen + '.', 'err')
        else self._log('TikTok: ' + resumen + '.', 'ok')
      })
    }).catch(function (e) {
      self._log('TikTok: error en el scraping — ' + e.message, 'err')
    }).then(function () { self._terminar() })
  },

  // Contenedor de la lista de cuentas dentro del modal abierto, o null.
  _findFollowListContainer: function () {
    var portal = document.querySelector('#tux-portal-container')
    if (!portal) return null

    var box = portal.querySelector('[class*="DivUserListContainer"]')
    if (box) return box

    var candidates = Array.from(portal.querySelectorAll('div,section,ul'))
      .filter(function (n) { return n.querySelector('a[href^="/@"]') })
    if (!candidates.length) return null
    candidates.sort(function (a, b) {
      return b.querySelectorAll('a[href^="/@"]').length - a.querySelectorAll('a[href^="/@"]').length
    })
    return candidates[0] || null
  },

  // Desplaza la lista hasta que deja de crecer.
  _scrollHastaElFinal: function (contenedor) {
    var self = this
    return new Promise(function (resolve) {
      var previousCount = 0, attempts = 0
      function step() {
        contenedor.scrollBy(0, Math.max(800, contenedor.clientHeight))
        window.scrollBy(0, 400)
        setTimeout(function () {
          var actualCount = contenedor.querySelectorAll('a[href^="/@"]').length
          if (actualCount === previousCount) { attempts++ } else { attempts = 0; previousCount = actualCount }
          if (attempts < 10 && !self._parar) { step() } else { resolve() }
        }, 1500)
      }
      step()
    })
  },

  // Fila de una cuenta de la lista: una petición de su página, leída como JSON y comprobada.
  _filaDeCuenta: function (usuario) {
    var D = NarsilTikTokDatos
    return this._pedirPagina('https://www.tiktok.com/@' + usuario, 'include').then(function (p) {
      var c = p.error ? { error: p.error } : D.cuenta(p.ambito, usuario)
      if (c.error) {
        return { 'ID': NarsilExport.missing('sin datos: ' + c.error), 'Username': usuario, 'Perfil URL': 'https://www.tiktok.com/@' + usuario }
      }
      return D.filaCuenta(c.user, c.stats)
    })
  },

  // ── Descarga a través de background.js ──────────────────────────────────────
  _sendDownload: function (filename, content, mimeType) {
    var safe = (filename || 'narsil').replace(/[\\/:*?"<>|]/g, '_').slice(0, 200)
    browser.runtime.sendMessage({ type: 'DOWNLOAD', filename: safe, content: content, mimeType: mimeType })
      .catch(function () {})
  },
  _sendDownloadBinary: function (filename, base64, mimeType) {
    var safe = (filename || 'narsil').replace(/[\\/:*?"<>|]/g, '_').slice(0, 200)
    browser.runtime.sendMessage({
      type: 'DOWNLOAD', filename: safe, content: base64, base64: true, mimeType: mimeType,
    }).catch(function () {})
  },

  // ── Contadores del panel ────────────────────────────────────────────────────
  _add: function (item) {
    var key = item._type + ':' + item.username
    if (this._seen[key]) return
    this._seen[key] = true
    this.collected.push(item)
    NarsilPanel && NarsilPanel.refresh && NarsilPanel.refresh()
  },

  // ── Captura pasiva: lo que la página ya trae, sin pedir nada ────────────────
  _verCuenta: function (user, stats) {
    if (!user || !user.uniqueId) return
    this._add({ _type: 'profile', username: user.uniqueId })
    this._cuentas[String(user.uniqueId).toLowerCase()] = { user: user, stats: stats || {} }
  },
  _verPublicacion: function (it) {
    if (!it || !it.id) return
    this._publicaciones[it.id] = it
    this._add({ _type: 'post', username: String(it.id) })
  },

  // Bloque incrustado que reenvía injector.js.
  onPageData: function (key, data) {
    try {
      if (key !== NarsilTikTokDatos.BLOQUE) return
      var sc = (data && data.__DEFAULT_SCOPE__) || {}
      var info = (sc['webapp.user-detail'] || {}).userInfo
      if (info) this._verCuenta(info.user, info.statsV2 || info.stats)
      this._verPublicacion(((sc['webapp.video-detail'] || {}).itemInfo || {}).itemStruct)
    } catch (_) {}
  },

  // Respuestas de datos que la página pide por su cuenta y reenvía injector.js.
  onNetworkRequest: function (url, body) {
    try {
      var self = this
      if (!body || typeof body !== 'object') return
      if (/\/api\/user\/detail/i.test(url) && body.userInfo) {
        self._verCuenta(body.userInfo.user, body.userInfo.statsV2 || body.userInfo.stats)
      } else if (/\/api\/[^?]*item_list/i.test(url) && Array.isArray(body.itemList)) {
        body.itemList.forEach(function (it) { self._verPublicacion(it) })
      } else if (/\/api\/item\/detail/i.test(url) && body.itemInfo) {
        self._verPublicacion(body.itemInfo.itemStruct)
      } else if (/\/api\/user\/list/i.test(url) && Array.isArray(body.userList)) {
        body.userList.forEach(function (e) {
          if (!e || !e.user || !e.user.uniqueId) return
          self._enLista[String(e.user.uniqueId).toLowerCase()] = e
          self._add({ _type: 'contact', username: e.user.uniqueId })
        })
      }
    } catch (_) {}
  },

  // ── Vigila si hay un modal con lista de cuentas, para ofrecer su botón ──────
  _initObserver: function () {
    var self    = this
    var pending = null
    var observer = new MutationObserver(function () {
      clearTimeout(pending)
      pending = setTimeout(function () {
        var wasOpen     = self._modalOpen
        self._modalOpen = !!self._findFollowListContainer()
        if (self._modalOpen !== wasOpen) {
          NarsilPanel && NarsilPanel.refreshActions && NarsilPanel.refreshActions()
        }
      }, 200)
    })
    observer.observe(document.body, { childList: true, subtree: true })
  },
}

// El observador arranca solo (document_idle: el body ya existe)
if (NarsilDetector.current() === 'tiktok') {
  NarsilModules.tiktok._initObserver()
}
