"""Vectores bge-m3 por OpenRouter, en lotes. Devuelve también el uso, para registrarlo en ai_calls."""

import json
import os
import time
import urllib.error
import urllib.request
from collections.abc import Callable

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


def openrouter(textos: list[str], avance: Callable[[int, int], None]) -> tuple[list[list[float]], dict]:
    """(vectores en el mismo orden, uso sumado {input_tokens, cost_usd, latency_ms, model}).
    `avance(hechos, total)` se llama al terminar cada lote."""
    vectores: list[list[float]] = []
    uso = {"input_tokens": 0, "cost_usd": 0.0, "latency_ms": 0, "model": MODEL}
    try:
        for i in range(0, len(textos), LOTE):
            lote = textos[i : i + LOTE]
            t0 = time.monotonic()
            req = urllib.request.Request(
                URL,
                data=json.dumps({"model": MODEL, "input": lote, "provider": PROVEEDORES}).encode(),
                headers={"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json"},
            )
            data = _pedir(req)
            if "error" in data:
                raise Transitorio(f"OpenRouter: {data['error']}")
            u = data.get("usage") or {}  # se suma antes de validar: un lote inválido igual se cobró
            uso["input_tokens"] += int(u.get("prompt_tokens") or 0)
            uso["cost_usd"] += float(u.get("cost") or 0)
            uso["latency_ms"] += int((time.monotonic() - t0) * 1000)
            filas = sorted(data["data"], key=lambda d: d["index"])
            if len(filas) != len(lote) or any(len(f["embedding"]) != DIM for f in filas):
                raise RuntimeError("OpenRouter devolvió vectores incompletos o de otra dimensión")
            vectores += [f["embedding"] for f in filas]
            avance(len(vectores), len(textos))
    except Exception as e:
        e.uso = uso  # lo ya cobrado de los lotes anteriores, para registrarlo aunque falle este
        raise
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
                raise RuntimeError(f"OpenRouter respondió {e.code}: {e.read()[:200]!r}") from e
            error = Transitorio(f"OpenRouter respondió {e.code}{_detalle(e)}")
            espera = float(e.headers.get("Retry-After") or 2 ** (intento + 1))
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            error = Transitorio(f"sin conexión con OpenRouter: {e}")
            espera = 2 ** (intento + 1)
        if intento < REINTENTOS - 1:
            dormir(min(espera, 30))
    raise error
