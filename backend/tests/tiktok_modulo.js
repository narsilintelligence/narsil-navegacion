#!/usr/bin/env node
// Banco de pruebas sin internet del módulo de TikTok de la extensión. Lo usa test_tiktok_modulo.py.
//   node tiktok_modulo.js <carpeta de la extensión> <carpeta de muestras>   (el escenario, en JSON por la entrada)
// Carga los ficheros reales de la extensión en un contexto aislado, con fetch, document y el panel simulados,
// ejecuta una acción y escribe en JSON lo que ha pasado: registro del panel, descargas, hojas y peticiones.
'use strict'
const fs = require('fs'), vm = require('vm'), path = require('path')
const [EXT, MUESTRAS] = process.argv.slice(2)
const esc = JSON.parse(fs.readFileSync(0, 'utf8'))
const leer = (f) => fs.readFileSync(path.join(MUESTRAS, f), 'utf8')
const cuerpo = (regla, url) => {
  let t = regla.texto !== undefined ? regla.texto : leer(regla.fichero)
  if (regla.id_original) t = t.split(regla.id_original).join((url.match(/\/video\/(\d+)/) || [])[1])
  return t
}
const regla = (reglas, url) => (reglas || []).find((r) => (r.exacta ? url === r.exacta : url.indexOf(r.contiene) !== -1))

function inyector() {
  // injector.js en una «página» simulada: se le mandan mensajes y se mira qué pide y qué contesta.
  const oyentes = [], emitidos = [], pedidas = []
  const win = {
    __narsil_injected: false,
    location: { hostname: esc.hostname || 'www.tiktok.com', origin: 'https://' + (esc.hostname || 'www.tiktok.com'), href: 'https://' + (esc.hostname || 'www.tiktok.com') + '/@bbcnews' },
    addEventListener: (t, f) => { if (t === 'message') oyentes.push(f) },
    postMessage: (m) => { if (m && m.data && m.data.data && m.data.data.__nodo) throw new Error('DataCloneError'); emitidos.push(m) },
    fetch: (u, o) => { pedidas.push({ url: String(u), opciones: o || {} }); return Promise.resolve({ status: 200, headers: { get: () => 'application/json' }, clone: () => ({ json: () => Promise.resolve({}) }), text: () => Promise.resolve('{"statusCode":0}') }) },
    document: { readyState: 'complete', cookie: '', getElementById: (id) => (esc.bloques || {})[id] ? { tagName: 'SCRIPT', textContent: esc.bloques[id] } : null, addEventListener() {} },
    XMLHttpRequest: function () {}, WebSocket: function () {}, WeakMap, URL, Object, JSON, String, Promise, console,
    setTimeout: () => 0, setInterval: () => 0,
  }
  win.XMLHttpRequest.prototype = { open() {}, send() {}, setRequestHeader() {}, addEventListener() {} }
  for (const k of Object.keys(esc.bloques || {})) win[k] = { tagName: 'SCRIPT', __nodo: true }   // el navegador expone el elemento como global
  win.window = win
  vm.createContext(win)
  vm.runInContext(fs.readFileSync(path.join(EXT, 'injector.js'), 'utf8'), win, { filename: 'injector.js' })
  for (const u of esc.peticiones_de_la_pagina || []) win.fetch(u)          // la web pide lo suyo: de ahí salen los parámetros de dispositivo
  pedidas.length = 0
  const otra = {}
  for (const m of esc.mensajes || []) {
    const e = { data: m.data, origin: m.origen || win.location.origin, source: m.otra_ventana ? otra : vm.runInContext('this', win) }
    oyentes.forEach((f) => f(e))
  }
  setTimeout(() => process.stdout.write(JSON.stringify({ pedidas, emitidos: emitidos.map((m) => ({ type: m.type, data: m.data && m.data.key ? { key: m.data.key } : m.data })) })), 20)
}

function modulo() {
  const registro = [], descargas = [], hojas = [], peticiones = [], oyentes = []
  const bloque = esc.documento ? (leer(esc.documento).match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/) || [])[1] : null
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, Date, Math, JSON, String, Number, Array, Object, RegExp, BigInt, Uint8Array, TextEncoder, encodeURIComponent,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    location: { pathname: esc.path, origin: 'https://www.tiktok.com', href: 'https://www.tiktok.com' + esc.path },
    document: { body: {}, querySelector: () => null, querySelectorAll: () => [], getElementById: (id) => (bloque && id === '__UNIVERSAL_DATA_FOR_REHYDRATION__' ? { textContent: bloque } : null) },
    MutationObserver: function () { this.observe = () => {} },
    NarsilPanel: { log: (m, t) => registro.push([t || '', m]), refresh() {}, refreshActions() {} },
    browser: { runtime: { sendMessage: (m) => { descargas.push({ filename: m.filename, binario: !!m.base64, contenido: m.base64 ? '' : m.content }); return Promise.resolve() } } },
    fetch: (url, o) => {
      o = o || {}
      peticiones.push({ url, credentials: o.credentials || '', cabeceras: Object.keys(o.headers || {}) })
      if (esc.parar_tras && peticiones.length >= esc.parar_tras) ctx.NarsilModules.tiktok._parar = true
      const r = regla(esc.rutas, url)
      if (!r) return Promise.reject(new Error('sin muestra para ' + url))
      return Promise.resolve({ status: r.status || 200, text: () => Promise.resolve(cuerpo(r, url)) })
    },
    addEventListener: (t, f) => { if (t === 'message') oyentes.push(f) },
    removeEventListener: (t, f) => { const i = oyentes.indexOf(f); if (i !== -1) oyentes.splice(i, 1) },
    // El módulo pide una ruta de datos «en la página»: aquí contesta un injector simulado con lo que diga el escenario.
    postMessage: (m) => {
      if (!m || m.__narsil_cmd !== 'TIKTOK_PEDIR') return
      peticiones.push({ url: m.url, en_pagina: true })
      const r = regla(esc.pagina, m.url)
      if (!r) return                                             // nadie contesta: salta el plazo del módulo
      const data = r.error ? { id: m.id, error: r.error } : { id: m.id, status: r.status || 200, texto: cuerpo(r, m.url) }
      setTimeout(() => oyentes.slice().forEach((f) => f({ source: vm.runInContext('this', ctx), origin: ctx.location.origin, data: { __narsil: true, type: 'TIKTOK_RESPUESTA', data } })), 0)
    },
  }
  ctx.window = ctx
  vm.createContext(ctx)
  for (const f of ['utils/export.js', 'modules/detector.js', 'modules/tiktok.js']) {
    let src = fs.readFileSync(path.join(EXT, f), 'utf8').replace(/^'use strict'/m, '').replace(/^var (Narsil\w+) =/gm, 'this.$1 =')
    if (f === 'modules/tiktok.js' && esc.quitar) {             // prueba de mutación: se quita un trozo del módulo
      if (src.indexOf(esc.quitar[0]) === -1) throw new Error('el trozo que se quiere quitar no está en el módulo')
      src = src.replace(esc.quitar[0], esc.quitar[1])
    }
    vm.runInContext(src, ctx, { filename: f })
  }
  const tt = ctx.NarsilModules.tiktok
  Object.keys(tt._pausas).forEach((k) => { tt._pausas[k] = k === 'pagina' ? 50 : 0 })
  const toXLSX = ctx.NarsilExport.toXLSX
  ctx.NarsilExport.toXLSX = (filas) => {
    hojas.push(filas.map((f) => { const o = {}; Object.keys(f).forEach((k) => { o[k] = f[k] && f[k].__narsilMissing ? '[' + f[k].value + ']' : f[k] }); return o }))
    return toXLSX(filas)
  }
  ;(async () => {
    const antes = peticiones.length
    for (const p of esc.pasiva || []) {
      if (p.bloque) tt.onPageData('__UNIVERSAL_DATA_FOR_REHYDRATION__', JSON.parse(leer(p.bloque).match(/<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/)[1]))
      if (p.red) tt.onNetworkRequest(p.red, JSON.parse(p.texto))
    }
    const sinPulsar = peticiones.length - antes
    const acciones = tt.getActions().map((a) => a.id)
    for (const a of esc.acciones || []) {
      const viejo = tt.runAction
      const p = { profile: () => tt._actionProfile(), country: () => tt._actionCountry(), post: () => tt._actionPost(), comments: () => tt._actionComments(),
        followers: () => tt._actionList(67, 'seguidores'), following: () => tt._actionList(21, 'seguidos'), posts: () => tt._actionPosts(), extend: () => tt._actionExtend() }[a]
      await p()
    }
    process.stdout.write(JSON.stringify({ registro, descargas, hojas, peticiones, acciones, acciones_despues: tt.getActions().map((a) => a.id), contadores: tt.stats(), peticiones_sin_pulsar: sinPulsar }))
  })().catch((e) => { process.stdout.write(JSON.stringify({ excepcion: String(e && e.stack || e) })) })
}

if (esc.modo === 'injector') inyector(); else modulo()
