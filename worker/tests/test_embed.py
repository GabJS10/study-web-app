import io
import json
import urllib.error
import urllib.request

import pytest

from worker import embed


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _http(code, headers=None):
    return urllib.error.HTTPError("u", code, "x", headers or {}, io.BytesIO(b"{}"))


def test_429_se_reintenta_con_espera_y_luego_responde(monkeypatch):
    respuestas = [_http(429, {"Retry-After": "1"}), _http(503), _Resp(json.dumps({"ok": 1}).encode())]

    def urlopen(req, timeout):
        r = respuestas.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    esperas = []
    assert embed._pedir(urllib.request.Request("http://x"), dormir=esperas.append) == {"ok": 1}
    assert esperas == [1.0, 4]  # Retry-After del 429; luego 2**2


def test_se_agotan_los_reintentos_y_es_transitorio(monkeypatch):
    def urlopen(req, timeout):
        raise _http(429)

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    esperas = []
    with pytest.raises(embed.Transitorio, match="429"):
        embed._pedir(urllib.request.Request("http://x"), dormir=esperas.append)
    assert len(esperas) == embed.REINTENTOS - 1


def test_400_no_se_reintenta(monkeypatch):
    def urlopen(req, timeout):
        raise _http(400)

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(RuntimeError, match="400"):
        embed._pedir(urllib.request.Request("http://x"), dormir=lambda s: pytest.fail("no debía esperar"))


def test_el_error_del_429_dice_que_respondio_openrouter(monkeypatch):
    def urlopen(req, timeout):
        raise urllib.error.HTTPError("u", 429, "x", {}, io.BytesIO(b'{"error":{"message":"Rate limit exceeded: upstream"}}'))

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(embed.Transitorio, match="429: .*Rate limit exceeded: upstream"):
        embed._pedir(urllib.request.Request("http://x"), dormir=lambda s: None)


def test_si_no_se_puede_leer_el_cuerpo_sigue_siendo_transitorio(monkeypatch):
    class Roto(io.BytesIO):
        def read(self, *a):
            raise ConnectionResetError("cortado")

    def urlopen(req, timeout):
        raise urllib.error.HTTPError("u", 429, "x", {}, Roto())

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(embed.Transitorio, match=r"^OpenRouter respondió 429$"):
        embed._pedir(urllib.request.Request("http://x"), dormir=lambda s: None)


def test_el_detalle_no_trae_caracteres_de_control(monkeypatch):
    def urlopen(req, timeout):
        raise urllib.error.HTTPError("u", 503, "x", {}, io.BytesIO(b"linea\n\x1b[31mroja" + b"x" * 500))

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(embed.Transitorio) as e:
        embed._pedir(urllib.request.Request("http://x"), dormir=lambda s: None)
    msg = str(e.value)
    assert "\n" not in msg and "\x1b" not in msg and len(msg) < 250


def test_pide_solo_deepinfra_con_la_clave_que_le_dan(monkeypatch):
    enviados = []

    def pedir(req):
        enviados.append((json.loads(req.data), req.get_header("Authorization")))
        return {"data": [{"index": 0, "embedding": [0.1] * embed.DIM}], "usage": {}}

    monkeypatch.setattr(embed, "_pedir", pedir)
    monkeypatch.setenv("OPENROUTER_API_KEY", "la-del-servidor")
    embed.openrouter(["hola"], "la-del-estudiante")
    (cuerpo, auth), = enviados
    assert cuerpo["provider"] == {"only": ["deepinfra"]}
    assert auth == "Bearer la-del-estudiante"


@pytest.mark.parametrize(
    "code, cuerpo, aviso",
    [(401, b"{}", "no acepta tu clave"), (402, b"{}", "no tiene saldo"), (403, b"Key limit exceeded (total limit)", "de gasto")],
)
def test_clave_rechazada_o_sin_saldo_no_se_reintenta(monkeypatch, code, cuerpo, aviso):
    def urlopen(req, timeout):
        raise urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(cuerpo))

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(embed.ClaveRechazada, match=aviso):
        embed._pedir(urllib.request.Request("http://x"), dormir=lambda s: pytest.fail("no debía esperar"))


def test_403_de_moderacion_no_es_culpa_de_la_clave(monkeypatch):
    def urlopen(req, timeout):
        raise urllib.error.HTTPError("u", 403, "x", {}, io.BytesIO(b"flagged"))

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    with pytest.raises(RuntimeError, match="403: flagged"):
        embed._pedir(urllib.request.Request("http://x"))
