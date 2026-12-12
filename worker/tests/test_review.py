"""Fallos aceptados de la revisión adversarial de las fases 3 y 4 (R7 y R8) en el worker."""

import threading
from unittest import mock

import psycopg
import pytest

import worker.proceso as P
from worker import embed, pdf
from worker.embed import Transitorio
from worker.proceso import procesar_documento

from .pdfs import con_texto
from .test_proceso import APP, app, documento, estado, falso, owner  # noqa: F401


def test_r7_2_r8_1_texto_con_nul_termina_listo_o_en_error_y_registra_el_costo(owner, app):  # noqa: F811
    """pypdf puede extraer \\x00; Postgres no lo guarda. Antes: excepción, el documento quedaba en 'processing' y el costo se perdía."""
    msg = documento(owner)
    with mock.patch.object(P, "paginas", lambda _b: ["hola\x00mundo " * 20]):
        try:
            procesar_documento(app, msg, lambda _k: b"", falso)
        except Exception:
            pass
    assert estado(owner, msg["document_id"])[0] in ("ready", "error")
    n = owner.execute("select count(*) from ai_calls where user_id = %s and task = 'embed_document'", (msg["user_id"],)).fetchone()[0]
    assert n == 1


def test_r8_1_paginas_limpia_nul_y_surrogates():
    class _Pag:
        def extract_text(self):
            return "A\x00B \ud800C"

    with mock.patch.object(pdf, "PdfReader", lambda _b: mock.Mock(pages=[_Pag()])):
        (t,) = pdf.paginas(b"")
    assert "\x00" not in t
    t.encode("utf-8")  # sin surrogates sueltos: no lanza UnicodeEncodeError


def test_r8_7_lote_ya_pagado_queda_en_ai_calls_si_falla_uno_posterior(owner, app):  # noqa: F811
    msg = documento(owner)
    error = Transitorio("OpenRouter respondió 503")
    error.uso = {"input_tokens": 32, "cost_usd": 0.0002, "latency_ms": 10, "model": "baai/bge-m3"}

    def a_medias(textos, avance):
        raise error

    with pytest.raises(Transitorio):
        procesar_documento(app, msg, lambda _k: con_texto(["uno dos tres"]), a_medias)
    fila = owner.execute("select status, cost_usd > 0 from ai_calls where user_id = %s and task = 'embed_document'", (msg["user_id"],)).fetchone()
    assert fila == ("error", True)


def test_r8_7_embed_adjunta_el_uso_de_los_lotes_pagados(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "x")
    respuestas = [
        {"data": [{"index": i, "embedding": [0.0] * 1024} for i in range(embed.LOTE)], "usage": {"prompt_tokens": 5, "cost": 0.001}},
        Transitorio("OpenRouter respondió 503"),
    ]

    def pedir(_req):
        r = respuestas.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(embed, "_pedir", pedir)
    avances = []
    with pytest.raises(Transitorio) as e:
        embed.openrouter(["t"] * (embed.LOTE + 1), lambda *a: avances.append(a))
    assert e.value.uso["cost_usd"] == 0.001 and e.value.uso["input_tokens"] == 5
    assert avances == [(embed.LOTE, embed.LOTE + 1)]  # solo los lotes que llegaron


def test_r7_16_dos_workers_a_la_vez_no_chocan_y_ambos_registran_costo(owner):  # noqa: F811
    msg = documento(owner)
    texto = con_texto(["uno dos tres cuatro"] * 3)
    barrera = threading.Barrier(2)
    resultados = []

    def emb(textos, avance):
        barrera.wait(timeout=10)
        return falso(textos, avance)

    def correr():
        with psycopg.connect(APP, autocommit=True) as c:
            resultados.append(procesar_documento(c, msg, lambda _k: texto, emb))

    hilos = [threading.Thread(target=correr) for _ in range(2)]
    for h in hilos:
        h.start()
    for h in hilos:
        h.join()
    assert sorted(resultados) == ["ready", "skip"]
    assert owner.execute("select count(*) from chunks where document_id = %s", (msg["document_id"],)).fetchone()[0] == 3
    assert owner.execute("select count(*) from ai_calls where user_id = %s", (msg["user_id"],)).fetchone()[0] == 2


def test_coderabbit_un_lote_invalido_igual_registra_su_costo(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "x")
    monkeypatch.setattr(embed, "_pedir", lambda _r: {"data": [{"index": 0, "embedding": [0.1] * 3}], "usage": {"prompt_tokens": 7, "cost": 0.5}})
    with pytest.raises(RuntimeError) as e:
        embed.openrouter(["hola"], lambda *a: None)
    assert e.value.uso["cost_usd"] == 0.5 and e.value.uso["input_tokens"] == 7


def test_coderabbit_error_no_pisa_un_documento_ya_listo(owner, app):  # noqa: F811
    msg = documento(owner, status="ready")
    P._error(app, msg, "tarde")
    assert estado(owner, msg["document_id"])[0] == "ready"
