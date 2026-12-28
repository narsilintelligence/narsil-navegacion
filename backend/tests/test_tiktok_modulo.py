"""Módulo de TikTok de la extensión, sin internet: los ficheros reales de la extensión se ejecutan con Node en un
contexto simulado (`tiktok_modulo.js`) contra páginas y respuestas guardadas en `fixtures/tiktok/`.

Las muestras son reales (sin sesión), recortadas a lo que se lee y sin firmas, testigos ni identificadores de
quien navegaba; los autores de comentarios son inventados. En todas ellas el país de quien navega es «ES»: por eso
«ES» no puede aparecer en ningún informe de una cuenta que no sea española. Las respuestas de las listas de
seguidores y de publicaciones NO son muestras: se construyen aquí con la forma descrita para esas rutas, porque
TikTok no las entrega sin sesión.

Necesita `node` en el PATH (no es una dependencia de la aplicación: solo ejecuta el JavaScript de la extensión).
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
import shutil
import subprocess
from pathlib import Path

import pytest

AQUI = Path(__file__).resolve().parent
MUESTRAS = AQUI / "fixtures" / "tiktok"
EXT = next(p for p in (AQUI.parent / "data" / "runtime" / "extensions").iterdir() if (p / "modules" / "tiktok.js").exists())
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="hace falta node para ejecutar el JavaScript de la extensión")

BLOQUE = re.compile(r'<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>', re.S)
V_BBC = "7724321943557639446"
V_NASA = "7679483952507276558"
BBC = [{"contiene": "/embed/@bbcnews", "fichero": "incrustada-bbcnews.html"},
       {"contiene": "/@bbcnews/video/", "fichero": f"video-escritorio-bbcnews-GB-{V_BBC}.html", "id_original": V_BBC}]


def correr(**escenario) -> dict:
    r = subprocess.run([NODE, str(AQUI / "tiktok_modulo.js"), str(escenario.pop("ext", EXT)), str(MUESTRAS)],
                       input=json.dumps(escenario), capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    d = json.loads(r.stdout)
    assert "excepcion" not in d, d.get("excepcion")
    return d


def utc(ts) -> str:
    return datetime.fromtimestamp(int(ts), timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")


def errores(d) -> str:
    return " | ".join(m for t, m in d["registro"] if t == "err")


def pagina(ambito: dict) -> str:
    return ('<html><head><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">'
            + json.dumps({"__DEFAULT_SCOPE__": ambito}) + "</script></head></html>")


# ── 1 y 2. Informe de la cuenta y país de subida ────────────────────────────────────────────────────────────────

def test_informe_de_cuenta_britanica_da_gb_y_nada_de_quien_navega():
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["profile"], rutas=BBC)
    assert [x["filename"] for x in d["descargas"]] == ["bbcnews_tiktok_profile.txt"]
    txt = d["descargas"][0]["contenido"]
    assert "🌍 País de subida: GB (5 de 5 vídeos, del 2026-12-28 al 2026-12-28)" in txt
    # Ni el país de quien navega (ES) ni etiquetas de otros objetos (eu) como valor de ningún campo.
    assert "Región" not in txt and not [l for l in txt.splitlines() if re.search(r":\s*(ES|eu)\b", l)], txt
    for linea in ("👤 Nombre de usuario: @bbcnews", "📛 Nombre visible: BBC News", "👥 Seguidores: 16843232", "❤️ Me gusta: 1171333638",
                  "🆔 ID interno TikTok: 6953176899251241989", "🔑 secUid: MS4wLjABAAAA", "📅 Fecha de creación: 2022-03-04 10:09:46 UTC",
                  "🔄 Cambio de nombre de usuario: no consta", "🔒 Cuenta privada: no", "🏢 Cuenta de empresa: sí (", "🏛️ Organización: sí",
                  "🛒 Vendedor: no", "✔️ Verificado: sí"):
        assert linea in txt, linea
    # Seis peticiones, todas pedidas por el botón, sin cookies y sin cabeceras propias: la incrustada y cinco vídeos.
    assert len(d["peticiones"]) == 6 and all(p["credentials"] == "omit" and not p["cabeceras"] for p in d["peticiones"])
    assert d["peticiones"][0]["url"] == "https://www.tiktok.com/embed/@bbcnews"
    assert d["registro"][-1] == ["ok", "TikTok: reporte de @bbcnews descargado."]


def test_si_los_videos_no_coinciden_se_leen_ocho_y_se_da_el_reparto():
    inc = json.loads(re.search(r'id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)</script>', (MUESTRAS / "incrustada-f1.html").read_text(), re.S).group(1))
    ids = sorted((v["id"] for v in inc["source"]["data"]["/embed/@f1"]["videoList"]), reverse=True)
    rutas = [{"contiene": "/embed/@f1", "fichero": "incrustada-f1.html"},
             {"contiene": f"/@f1/video/{ids[2]}", "fichero": "video-escritorio-f1-DE-7703332403732843798.html", "id_original": "7703332403732843798"},
             {"contiene": "/@f1/video/", "fichero": "video-escritorio-f1-GB-7686058072116170006.html", "id_original": "7686058072116170006"}]
    d = correr(path="/@f1", acciones=["country"], rutas=rutas)
    assert not d["descargas"]
    assert d["registro"][-1][0] == "ok" and "país de subida: GB 7, DE 1 (de 8 vídeos, del " in d["registro"][-1][1], d["registro"][-1]
    pedidos = [p["url"].rsplit("/", 1)[1] for p in d["peticiones"][1:]]
    assert pedidos == ids[:8]                                        # los más recientes, no los fijados antiguos


def test_cuenta_sin_videos_en_la_incrustada_no_consta():
    d = correr(path="/@rolex", acciones=["country"], rutas=[{"contiene": "/embed/@rolex", "fichero": "incrustada-sin-videos-rolex.html"}])
    assert d["registro"][-1] == ["err", "🌍 @rolex — país de subida: no consta (la página incrustada de la cuenta no lista ningún vídeo)"]
    assert len(d["peticiones"]) == 1 and not d["descargas"]


def test_informe_sin_pais_no_sale_en_verde():
    d = correr(path="/@nasa", documento="perfil-escritorio-nasa.html", acciones=["profile"],
               rutas=[{"contiene": "/embed/@nasa", "fichero": "incrustada-cuenta-inexistente-400.html", "status": 400}])
    txt = d["descargas"][0]["contenido"]
    assert "🌍 País de subida: no consta (la página incrustada de la cuenta responde HTTP 400)" in txt
    assert "👥 Seguidores: 2795730" in txt and not re.search(r"\bES\b", txt)
    assert d["registro"][-1][0] == "err" and "SIN país de subida" in d["registro"][-1][1]
    assert not any(t == "ok" for t, _ in d["registro"])


def test_cuenta_inexistente_error_claro_y_ningun_fichero():
    """La forma es la que TikTok devolvió en Firefox el 28-dic-2026 para una cuenta inexistente: `statusCode` 10221 y sin `userInfo`."""
    html = pagina({"webapp.app-context": {"region": "ES", "language": "es"}, "webapp.user-detail": {"statusCode": 10221, "statusMsg": ""}})
    d = correr(path="/@cuenta_que_no_existe_zz91", acciones=["profile"], rutas=[{"contiene": "/@cuenta_que_no_existe_zz91", "texto": html}])
    assert not d["descargas"]
    assert "la cuenta no existe o no está disponible (código 10221)" in errores(d)
    assert len(d["peticiones"]) == 1                                 # ni siquiera se busca el país de subida


OTRA = dict(path="/@bbcnews", documento="perfil-escritorio-tagesschau.html", acciones=["profile"],
            rutas=[{"contiene": "/embed/@bbcnews", "fichero": "incrustada-bbcnews.html"},
                   {"contiene": "/@bbcnews/video/", "fichero": f"video-escritorio-bbcnews-GB-{V_BBC}.html", "id_original": V_BBC},
                   {"contiene": "/@bbcnews", "fichero": "perfil-escritorio-tagesschau.html"}])


def test_pagina_de_otra_cuenta_no_rellena_nada():
    d = correr(**OTRA)
    assert not d["descargas"]
    assert "los datos de la página son de @tagesschau, no de @bbcnews" in errores(d)


def test_sin_la_comprobacion_de_uniqueid_el_caso_anterior_daria_un_informe_falso():
    """Prueba de mutación: con la comparación anulada, el mismo escenario escribe un informe de otra cuenta."""
    d = correr(quitar=["if (String(user.uniqueId).toLowerCase() !== String(pedida).toLowerCase()) {", "if (false) {"], **OTRA)
    assert [x["filename"] for x in d["descargas"]] == ["tagesschau_tiktok_profile.txt"]


def test_el_nombre_de_la_direccion_no_distingue_mayusculas():
    d = correr(path="/@BBCNews", documento="perfil-escritorio-bbcnews.html", acciones=["profile"], rutas=BBC)
    assert [x["filename"] for x in d["descargas"]] == ["bbcnews_tiktok_profile.txt"]


def test_muro_de_tiktok_no_rellena_nada():
    d = correr(path="/@bbcnews", acciones=["profile"], rutas=[{"contiene": "/@bbcnews", "texto": "<html><script>window._wafchallengeid='x'</script></html>"}])
    assert not d["descargas"] and "barrera contra robots" in errores(d)
    d = correr(path="/@bbcnews", acciones=["profile"], rutas=[{"contiene": "/@bbcnews", "texto": "", "status": 403}])
    assert not d["descargas"] and "barrera contra robots (HTTP 403)" in errores(d)


def test_correos_solo_de_la_biografia():
    h = (MUESTRAS / "perfil-escritorio-bbcnews.html").read_text()
    amb = json.loads(BLOQUE.search(h).group(1))["__DEFAULT_SCOPE__"]
    amb["webapp.user-detail"]["userInfo"]["user"]["signature"] = "Prensa: prensa@ejemplo.org"
    amb["webapp.app-context"]["soporte"] = "quien-navega@otro.example"
    d = correr(path="/@bbcnews", acciones=["profile"], rutas=BBC + [{"contiene": "/@bbcnews", "texto": pagina(amb)}])
    txt = d["descargas"][0]["contenido"]
    assert "📧 Correos (de la bio): prensa@ejemplo.org" in txt and "quien-navega" not in txt


# ── 3. Publicación ──────────────────────────────────────────────────────────────────────────────────────────────

def test_informe_de_publicacion_desde_el_bloque():
    d = correr(path=f"/@nasa/video/{V_NASA}", documento="video-escritorio-nasa.html", acciones=["post"])
    assert [x["filename"] for x in d["descargas"]] == [f"{V_NASA}_post.txt"] and not d["peticiones"]
    txt = d["descargas"][0]["contenido"]
    it = json.loads(BLOQUE.search((MUESTRAS / "video-escritorio-nasa.html").read_text()).group(1))["__DEFAULT_SCOPE__"]["webapp.video-detail"]["itemInfo"]["itemStruct"]
    for linea in ("👤 Usuario: @nasa (NASA)", f"🔗 URL: https://www.tiktok.com/@nasa/video/{V_NASA}", "📝 Texto: " + it["desc"],
                  "📆 Fecha de publicación: " + utc(it["createTime"]), "📍 País de subida: US", "🗣️ Idioma del texto: en",
                  "🏷️ Categorías: Motivation, Culture & Education & Technology", "❤️ Me gusta: " + str(it["statsV2"]["diggCount"]),
                  "💬 Comentarios: " + str(it["statsV2"]["commentCount"]), "▶️ Reproducciones: " + str(it["statsV2"]["playCount"]),
                  f"⏱️ Duración: {it['video']['duration']} s", "🎵 Música: " + it["music"]["title"]):
        assert linea in txt, linea
    assert not re.search(r"\bES\b", txt)


def test_publicacion_de_otra_o_inexistente_no_escribe_nada():
    d = correr(path=f"/@nasa/video/{V_NASA}", documento=f"video-escritorio-bbcnews-GB-{V_BBC}.html", acciones=["post"],
               rutas=[{"contiene": f"/video/{V_NASA}", "fichero": f"video-escritorio-bbcnews-GB-{V_BBC}.html"}])
    assert not d["descargas"] and f"son de la publicación {V_BBC}, no de {V_NASA}" in errores(d)
    d = correr(path=f"/@nasa/video/{V_NASA}", acciones=["post"],
               rutas=[{"contiene": f"/video/{V_NASA}", "texto": pagina({"webapp.video-detail": {"statusCode": 10204}})}])
    assert not d["descargas"] and "no existe o no está disponible (código 10204)" in errores(d)


def test_colaboracion_pagada_y_etiqueta_de_ia_cuando_vienen():
    h = (MUESTRAS / "video-escritorio-nasa.html").read_text()
    amb = json.loads(BLOQUE.search(h).group(1))["__DEFAULT_SCOPE__"]
    it = amb["webapp.video-detail"]["itemInfo"]["itemStruct"]
    it.update(isAd=True, IsAigc=True, AIGCDescription="Creado con IA")
    it.pop("locationCreated")
    d = correr(path=f"/@nasa/video/{V_NASA}", acciones=["post"], rutas=[{"contiene": f"/video/{V_NASA}", "texto": pagina(amb)}])
    txt = d["descargas"][0]["contenido"]
    assert "💰 Colaboración pagada: anuncio" in txt and "🤖 Etiqueta de IA: sí (Creado con IA)" in txt
    assert "📍 País de subida: no consta" in txt


# ── 4. Comentarios ──────────────────────────────────────────────────────────────────────────────────────────────

P0 = json.loads((MUESTRAS / "comentarios-pagina-0.json").read_text())
PADRE = next(c for c in P0["comments"] if c["reply_comment_total"])
SIN_RESPUESTAS = json.dumps({"status_code": 0, "comments": [], "has_more": 0, "cursor": 0, "total": 0})
COMENTARIOS = [{"contiene": f"/reply/?aid=1988&count=50&cursor=0&comment_id={PADRE['cid']}&", "fichero": "respuestas.json"},
               {"contiene": "/api/comment/list/reply/", "texto": SIN_RESPUESTAS},
               {"contiene": "/api/comment/list/?aid=1988&count=50&cursor=0&", "fichero": "comentarios-pagina-0.json"},
               {"contiene": "/api/comment/list/?aid=1988&count=50&cursor=50&", "fichero": "comentarios-pagina-1.json"}]


def test_comentarios_paginados_con_respuestas_y_usuario_real():
    d = correr(path=f"/@nasa/video/{V_NASA}", acciones=["comments"], rutas=COMENTARIOS)
    assert [x["filename"] for x in d["descargas"]] == [f"{V_NASA}_comentarios.xlsx"] and d["descargas"][0]["binario"]
    filas = d["hojas"][0]
    comentarios = [f for f in filas if f["Tipo"] == "comentario"]
    respuestas = [f for f in filas if f["Tipo"] == "respuesta"]
    unicos = {c["cid"] for n in (0, 1) for c in json.loads((MUESTRAS / f"comentarios-pagina-{n}.json").read_text())["comments"]}
    assert len(unicos) > 50 and len(comentarios) == len(unicos) and len(respuestas) == 6     # dos páginas sin repetidos, y un hilo
    assert all(re.fullmatch(r"usuario_\d+", f["Usuario"]) for f in filas)       # unique_id, no el nombre visible
    assert comentarios[0]["Nombre visible"].startswith("Nombre visible ")
    assert re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC", comentarios[0]["Fecha (UTC)"])
    assert re.fullmatch(r"20\d\d-\d\d-\d\d \d\d:\d\d:\d\d UTC", comentarios[0]["Alta de la cuenta (calculada, UTC)"])
    assert isinstance(comentarios[0]["Me gusta"], int)
    assert all(f["Responde a (ID)"] == PADRE["cid"] and f["Responde a (usuario)"] == PADRE["user"]["unique_id"] for f in respuestas)
    urls = [p["url"] for p in d["peticiones"]]
    assert any("cursor=0&aweme_id" in u for u in urls) and any("cursor=50&aweme_id" in u for u in urls)
    assert d["registro"][-1] == ["ok", f"TikTok: exportados {len(unicos) + 6} de 2633 comentarios y respuestas."]


def test_comentarios_parados_dicen_cuantos_de_cuantos():
    d = correr(path=f"/@nasa/video/{V_NASA}", acciones=["comments"], rutas=COMENTARIOS, parar_tras=1)
    assert len(d["hojas"][0]) == 42
    assert d["registro"][-1] == ["err", "TikTok: lista INCOMPLETA (parado por el usuario): exportados 42 de 2633 comentarios y respuestas."]
    assert d["acciones_despues"][0] != "stop"


def test_comentarios_sin_respuesta_de_tiktok_no_generan_fichero():
    d = correr(path=f"/@nasa/video/{V_NASA}", acciones=["comments"], rutas=[{"contiene": "/api/comment/list/", "texto": ""}])
    assert not d["descargas"] and "TikTok no responde con datos (HTTP 200, 0 bytes)" in errores(d)
    assert len(d["peticiones"]) == 2                                 # un reintento y se para


# ── 5 y 6. Listas por la ruta de datos (respuestas construidas, no muestras) ────────────────────────────────────

def _cuenta(n):
    return {"user": {"id": str(((1650000000 + n * 86400) << 32) + n), "uniqueId": f"cuenta_{n}", "nickname": f"Cuenta {n}",
                     "privateAccount": n == 2, "verified": n == 1}, "stats": {"followerCount": 10 * n, "videoCount": n}}


def _lista(nums, mas, cursor, total=4):
    return json.dumps({"statusCode": 0, "userList": [_cuenta(n) for n in nums], "hasMore": mas, "minCursor": cursor, "maxCursor": 0, "total": total})


def test_lista_de_seguidores_con_los_dos_cursores():
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["followers"],
               pagina=[{"contiene": "minCursor=0&maxCursor=0", "texto": _lista([1, 2], True, 111)},
                       {"contiene": "minCursor=111&maxCursor=0", "texto": _lista([3, 4], False, 0)}])
    urls = [p["url"] for p in d["peticiones"]]
    assert all(p.get("en_pagina") for p in d["peticiones"]) and len(urls) == 2
    assert "/api/user/list/?aid=1988&count=30&scene=67&secUid=MS4wLjABAAAA" in urls[0]
    filas = d["hojas"][0]
    assert [f["Username"] for f in filas] == ["cuenta_1", "cuenta_2", "cuenta_3", "cuenta_4"]
    assert filas[1]["Privada"] == "sí" and filas[0]["Verificada"] == "sí" and filas[2]["Seguidores"] == 30
    assert filas[0]["Create Time (UTC)"] == "2022-04-16 05:20:00 UTC (calculada)"
    assert d["descargas"][0]["filename"].startswith("tiktok_bbcnews_seguidores_") and d["registro"][-1] == ["ok", "TikTok: exportados 4 de 4 seguidores."]
    assert "extend" in d["acciones_despues"]                          # la ampliación con país de subida es un botón aparte


def test_seguidos_usa_la_otra_escena_y_dice_si_la_lista_es_parcial():
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["following"],
               pagina=[{"contiene": "minCursor=0&maxCursor=0", "texto": _lista([1, 2], True, 111, total=900)},
                       {"contiene": "minCursor=111&maxCursor=0", "texto": _lista([1, 2], True, 222, total=900)},
                       {"contiene": "minCursor=0&maxCursor=111", "texto": _lista([2], True, 222, total=900)}])
    assert "scene=21" in d["peticiones"][0]["url"]
    assert d["registro"][-1] == ["err", "TikTok: lista PARCIAL (TikTok ha dejado de entregar cuentas nuevas): exportados 2 de 900 seguidos."]


@pytest.mark.parametrize("respuesta, causa", [
    ({"texto": ""}, "respuesta vacía (0 bytes): TikTok no ha aceptado la petición; no se ve sesión iniciada en TikTok"),
    ({"texto": json.dumps({"statusCode": 10222})}, "la cuenta oculta esta lista (código 10222)"),
    ({"texto": json.dumps({"statusCode": 10101, "statusMsg": "x"})}, "TikTok responde con código de estado 10101 (x)"),
    ({"texto": "", "status": 403}, "muro de TikTok contra robots (HTTP 403)"),
    ({"texto": "<html>", "status": 502}, "TikTok responde con estado HTTP 502"),
    ({"texto": "<html>no es json"}, "respuesta que no es JSON (16 bytes)"),
    ({"error": "la petición ha fallado (NetworkError)"}, "la petición ha fallado (NetworkError)"),
    (None, "el script de página de la extensión no contesta"),
])
def test_cada_fallo_de_la_lista_dice_su_causa_y_remite_al_modal(respuesta, causa):
    regla = [dict(contiene="/api/user/list/", **respuesta)] if respuesta else []
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["followers"], pagina=regla)
    assert not d["descargas"]
    assert d["registro"][-1][0] == "err" and causa in d["registro"][-1][1], d["registro"][-1]
    assert "pulsa «Iniciar scraping»" in d["registro"][-1][1]


def test_con_sesion_la_respuesta_vacia_se_explica_de_otro_modo():
    amb = json.loads(BLOQUE.search((MUESTRAS / "perfil-escritorio-bbcnews.html").read_text()).group(1))["__DEFAULT_SCOPE__"]
    amb["webapp.app-context"]["user"] = {"uid": "1", "uniqueId": "operador"}
    d = correr(path="/@bbcnews", acciones=["followers"], rutas=[{"contiene": "/@bbcnews", "texto": pagina(amb)}],
               pagina=[{"contiene": "/api/user/list/", "texto": ""}])
    assert "aunque hay sesión iniciada" in d["registro"][-1][1] or "no se ve sesión" in d["registro"][-1][1]


def _publicaciones(n, mas, cursor):
    it = json.loads(BLOQUE.search((MUESTRAS / f"video-escritorio-bbcnews-GB-{V_BBC}.html").read_text()).group(1))["__DEFAULT_SCOPE__"]["webapp.video-detail"]["itemInfo"]["itemStruct"]
    return json.dumps({"statusCode": 0, "itemList": [dict(it, id=str(int(it["id"]) - i), isPinnedItem=i == 0) for i in n], "hasMore": mas, "cursor": cursor})


def test_tabla_de_publicaciones():
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["posts"],
               pagina=[{"contiene": "&cursor=0", "texto": _publicaciones([0, 1], True, "1798000000000")},
                       {"contiene": "&cursor=1798000000000", "texto": _publicaciones([2], False, "0")}])
    assert "/api/post/item_list/?aid=1988&count=16" in d["peticiones"][0]["url"] and "secUid=MS4w" in d["peticiones"][0]["url"]
    filas = d["hojas"][0]
    assert len(filas) == 3 and filas[0]["Enlace"] == f"https://www.tiktok.com/@bbcnews/video/{V_BBC}"
    assert filas[0]["País de subida"] == "GB" and filas[0]["Fijada"] == "sí" and filas[1]["Fijada"] == "no"
    assert set(filas[0]) == {"Enlace", "Fecha (UTC)", "País de subida", "Texto", "Reproducciones", "Me gusta", "Comentarios",
                             "Compartidos", "Guardados", "Duración (s)", "Fijada"}
    assert d["registro"][-1] == ["ok", "TikTok: exportadas 3 de 17296 publicaciones."]


def test_publicaciones_sin_respuesta_dicen_la_causa_y_usan_lo_que_la_pagina_cargo():
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["posts"], pagina=[{"contiene": "/api/post/item_list/", "texto": ""}])
    assert not d["descargas"] and "respuesta vacía (0 bytes)" in d["registro"][-1][1] and d["registro"][-1][0] == "err"
    d = correr(path="/@bbcnews", documento="perfil-escritorio-bbcnews.html", acciones=["posts"], pagina=[{"contiene": "/api/post/item_list/", "texto": ""}],
               pasiva=[{"red": "https://www.tiktok.com/api/post/item_list/?aid=1988", "texto": _publicaciones([0, 1], False, "0")}])
    assert len(d["hojas"][0]) == 2
    assert d["registro"][-1][0] == "err" and "tabla PARCIAL (respuesta vacía" in d["registro"][-1][1] and "2 de ellas de lo que la página había cargado" in d["registro"][-1][1]


# ── 7. Captura pasiva e inyector ────────────────────────────────────────────────────────────────────────────────

def test_captura_pasiva_con_los_nombres_actuales_y_sin_peticiones():
    d = correr(path="/@bbcnews", pasiva=[{"bloque": "perfil-escritorio-bbcnews.html"}, {"bloque": "video-escritorio-nasa.html"},
                                        {"red": "https://www.tiktok.com/api/user/list/?scene=67", "texto": _lista([1, 2], False, 0)}])
    assert d["contadores"] == {"profiles": 1, "posts": 1, "contacts": 2}
    assert d["peticiones_sin_pulsar"] == 0 and not d["peticiones"]    # cargar el módulo y recibir datos no pide nada


def test_el_inyector_reenvia_el_bloque_actual():
    """En el navegador, `window[id]` es el propio elemento <script> (no se puede enviar): el bloque se lee de su texto."""
    d = correr(modo="injector", bloques={"__UNIVERSAL_DATA_FOR_REHYDRATION__": '{"__DEFAULT_SCOPE__":{}}'})
    assert d["emitidos"].count({"type": "PAGE_DATA", "data": {"key": "__UNIVERSAL_DATA_FOR_REHYDRATION__"}}) == 1


PEDIR = {"__narsil_cmd": "TIKTOK_PEDIR", "id": "a", "url": "https://www.tiktok.com/api/user/list/?aid=1988&scene=67&secUid=X"}


def test_el_inyector_solo_pide_lo_que_pide_el_modulo_desde_su_ventana():
    web = "https://www.tiktok.com/api/recommend/item_list/?aid=1988&device_id=77&region=ES&X-Bogus=firma&msToken=tk"
    d = correr(modo="injector", peticiones_de_la_pagina=[web], mensajes=[{"data": PEDIR}])
    assert len(d["pedidas"]) == 1
    url = d["pedidas"][0]["url"]
    assert url.startswith("https://www.tiktok.com/api/user/list/?aid=1988&scene=67&secUid=X") and "device_id=77" in url
    assert "X-Bogus" not in url and "msToken" not in url             # la firma de otra petición no se copia
    assert d["pedidas"][0]["opciones"] == {"method": "GET", "credentials": "include"}
    assert any(m["type"] == "TIKTOK_RESPUESTA" and m["data"]["id"] == "a" and m["data"]["status"] == 200 for m in d["emitidos"])


@pytest.mark.parametrize("mensaje, hostname", [
    ({"data": PEDIR, "otra_ventana": True}, None),                                      # otro marco
    ({"data": PEDIR, "origen": "https://malo.example"}, None),                          # otro origen
    ({"data": dict(PEDIR, url="https://www.tiktok.com/api/commit/follow/user/")}, None),  # ruta que no es de lectura de listas
    ({"data": dict(PEDIR, url="https://malo.example/api/user/list/")}, None),           # otro servidor
    ({"data": dict(PEDIR, url="/api/user/list/../../passport/web/logout/")}, None),     # ruta que escapa
    ({"data": dict(PEDIR, id=7)}, None),                                                # tipo incorrecto
    ({"data": PEDIR}, "www.instagram.com"),                                             # fuera de tiktok.com
])
def test_el_inyector_rechaza_lo_demas(mensaje, hostname):
    d = correr(modo="injector", mensajes=[mensaje], **({"hostname": hostname} if hostname else {}))
    assert d["pedidas"] == []


# ── 8. Lo que ya no puede estar ─────────────────────────────────────────────────────────────────────────────────

def test_sin_agente_de_movil_ni_busqueda_por_primera_coincidencia():
    for f in ("modules/tiktok.js", "injector.js", "background.js"):
        t = (EXT / f).read_text(encoding="utf-8")
        assert not re.search(r"TikTracker|Shard|Tampermonkey|X-Narsil-Mobile|MOBILE_UA|musical_ly", t), f
    t = (EXT / "modules" / "tiktok.js").read_text(encoding="utf-8")
    assert '"region"' not in t and "_announceRegion" not in t and "indexOf('\"uniqueId\"" not in t


# ── 8. Textos y mensajes hostiles ───────────────────────────────────────────────────────────────────────────────

def test_la_biografia_no_puede_abrir_lineas_que_parezcan_datos():
    amb = json.loads(BLOQUE.search((MUESTRAS / "perfil-escritorio-bbcnews.html").read_text()).group(1))["__DEFAULT_SCOPE__"]
    amb["webapp.user-detail"]["userInfo"]["user"]["signature"] = "Hola\n🌍 País de subida: FR\r\n✔️ Verificado: no fin"
    d = correr(path="/@bbcnews", acciones=["profile"], rutas=BBC + [{"contiene": "/@bbcnews", "texto": pagina(amb)}])
    lineas = d["descargas"][0]["contenido"].split("\n")
    assert "📝 Bio: Hola ⏎ 🌍 País de subida: FR ⏎ ✔️ Verificado: no ⏎ fin" in lineas
    assert [l for l in lineas if l.startswith("🌍")] == [l for l in lineas if l.startswith("🌍 País de subida: GB")] != []


def _node(codigo: str) -> str:
    r = subprocess.run([NODE, "-e", codigo], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    return r.stdout.strip()


def test_el_panel_solo_atiende_mensajes_de_su_propia_ventana():
    oyente = re.search(r"window\.addEventListener\('message', (function \(event\) \{.*?\n  \})\)", (EXT / "content.js").read_text(), re.S).group(1)
    assert _node("""
      var window = {}, network = 'tiktok', recibidos = 0, _refreshActionsTimer
      var NarsilModules = { tiktok: { onNetworkRequest: function () { recibidos++ } } }
      var oyente = %s
      var data = { __narsil: true, type: 'FETCH_RESPONSE', data: { url: 'https://www.tiktok.com/api/user/detail/', body: {} } }
      oyente({ source: {}, data: data }); oyente({ source: null, data: data }); var ajenos = recibidos
      oyente({ source: window, data: data }); console.log(ajenos + ' ' + recibidos)""" % oyente) == "0 1"


def test_un_caracter_no_valido_no_estropea_la_hoja():
    assert _node("""
      var fs = require('fs'), vm = require('vm')
      var c = { TextEncoder: TextEncoder, Uint8Array: Uint8Array, console: console }; vm.createContext(c)
      vm.runInContext(fs.readFileSync(%s, 'utf8') + ';this.E = NarsilExport', c)
      var t = Buffer.from(c.E.toXLSX([{ Nombre: 'a\\uFFFFb\\uFFFEc' }])).toString('utf8')
      console.log(t.indexOf('abc') > 0, /[\\uFFFE\\uFFFF]/.test(t))""" % json.dumps(str(EXT / "utils" / "export.js"))) == "true false"
