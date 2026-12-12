"""Vectores bge-m3 por OpenRouter, un lote por llamada. Devuelve también el uso, para registrarlo en ai_calls."""

import json
import time
import urllib.error
import urllib.request

URL = "https://openrouter.ai/api/v1/embeddings"
MODEL = "baai/bge-m3"
DIM = 1024
LOTE = 32
REINTENTOS = 4  # por lote, ante 429 o 5xx, con espera creciente (respeta Retry-After)
# bge-m3 lo sirven DeepInfra y Parasail; Parasail respondía 429 «engine overloaded» (10 dic. 2026): solo DeepInfra.
# Si DeepInfra cae, no hay respaldo: el lote falla y se reintenta (y luego la cola), como cualquier 5xx.
PROVEEDORES = {"only": ["deepinfra"]}


class Transitorio(Exception):
    """Fallo que se arregla reintentando (red, 5xx, 429): el mensaje vuelve a la cola."""


class ClaveRechazada(Exception):
    """La clave del estudiante no sirve (inválida, sin saldo o en su límite): reintentar no lo arregla."""


def openrouter(textos: list[str], clave: str) -> tuple[list[list[float]], dict]:
    """Un lote: (vectores en el mismo orden, uso {input_tokens, cost_usd, latency_ms, model})."""
    t0 = time.monotonic()
    req = urllib.request.Request(
        URL,
        data=json.dumps({"model": MODEL, "input": textos, "provider": PROVEEDORES}).encode(),
        headers={"Authorization": f"Bearer {clave}", "Content-Type": "application/json"},
    )
    data = _pedir(req)
    if "error" in data:
        raise Transitorio(f"OpenRouter: {data['error']}")
    u = data.get("usage") or {}
    uso = {
        "input_tokens": int(u.get("prompt_tokens") or 0),
        "cost_usd": float(u.get("cost") or 0),
        "latency_ms": int((time.monotonic() - t0) * 1000),
        "model": MODEL,
    }
    try:
        vectores = [f["embedding"] for f in sorted(data["data"], key=lambda d: d["index"])]
        valido = len(vectores) == len(textos) and all(len(v) == DIM for v in vectores)
    except (KeyError, TypeError):  # faltan campos o no son del tipo esperado
        valido = False
    if not valido:
        e = RuntimeError("OpenRouter devolvió vectores incompletos o de otra dimensión")
        e.uso = uso  # un lote inválido igual se cobró
        raise e
    return vectores, uso


def _detalle(e: urllib.error.HTTPError) -> str:
    """Hasta 200 bytes del cuerpo (dicen si el límite es de la cuenta o del proveedor de bge-m3), sin caracteres de
    control. Leerlo es opcional: si falla, el error sigue siendo transitorio, solo sin detalle."""
    try:
        texto = e.read(200).decode(errors="replace")
    except Exception:
        return ""
    texto = "".join(c if c.isprintable() else " " for c in texto).strip()
    return f": {texto}" if texto else ""


def _pedir(req: urllib.request.Request, dormir=time.sleep) -> dict:
    """POST con reintentos ante 429/5xx/red; si se agotan, Transitorio (el mensaje vuelve a la cola)."""
    for intento in range(REINTENTOS):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code != 429 and e.code < 500:
                detalle = _detalle(e)
                # Como errorDeClave en web/lib/ai-key.ts: el 403 también es de la moderación; solo cuenta si habla del límite.
                if e.code == 401:
                    raise ClaveRechazada("OpenRouter no acepta tu clave. Cámbiala en tu Perfil de estudio.") from e
                if e.code == 402 or (e.code == 403 and "limit" in detalle.lower()):
                    raise ClaveRechazada(
                        "Tu clave de OpenRouter no tiene saldo o llegó a su límite de gasto."
                        " Agrégale saldo en OpenRouter o cámbiala en tu Perfil de estudio."
                    ) from e
                raise RuntimeError(f"OpenRouter respondió {e.code}{detalle}") from e
            error = Transitorio(f"OpenRouter respondió {e.code}{_detalle(e)}")
            espera = float(e.headers.get("Retry-After") or 2 ** (intento + 1))
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            error = Transitorio(f"sin conexión con OpenRouter: {e}")
            espera = 2 ** (intento + 1)
        if intento < REINTENTOS - 1:
            dormir(min(espera, 30))
    raise error
