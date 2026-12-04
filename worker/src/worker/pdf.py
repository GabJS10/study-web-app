"""Texto por página, fragmentos con su página e idioma de cada fragmento (sin red ni base de datos)."""

import io
import re
from collections import Counter

from pypdf import PdfReader

PALABRAS = 500  # tamaño del fragmento
SOLAPE = 50  # palabras que repite el fragmento siguiente (contexto entre cortes)


class PdfSinTexto(Exception):
    """El PDF no tiene texto extraíble (escaneado o solo imágenes)."""


def paginas(pdf: bytes) -> list[str]:
    """Texto de cada página (índice 0 = página 1). Lanza PdfSinTexto si ninguna tiene texto."""
    # Postgres no guarda NUL ni surrogates sueltos, y pypdf puede devolverlos en PDF reales.
    textos = [(p.extract_text() or "").replace("\x00", "").encode("utf-8", "replace").decode() for p in PdfReader(io.BytesIO(pdf)).pages]
    if not any(t.strip() for t in textos):
        raise PdfSinTexto("PDF escaneado: sin texto (el OCR llega después)")
    return textos


def fragmentos(textos: list[str], palabras: int = PALABRAS, solape: int = SOLAPE) -> list[tuple[int, str]]:
    """(número de página, texto) en orden. Un fragmento nunca mezcla páginas: la cita es documento + página."""
    out: list[tuple[int, str]] = []
    paso = palabras - solape
    for n, texto in enumerate(textos, start=1):
        ws = texto.split()
        for i in range(0, max(len(ws) - solape, 1), paso):
            trozo = ws[i : i + palabras]
            if trozo:
                out.append((n, " ".join(trozo)))
    return out


_ES = set("de la que el en y los se del las un por con no una su para es al lo como más pero sus le ya o fue este ha sí porque esta son entre cuando muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mí antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros".split())
_EN = set("the of and to in is that it for was on are as with his they at be this from have or by one had not but what all were when we there can an your which their said if do will each about how up out them then she many some so these would other into has more her two like him see time could no make than first been its who now people my made over did down only way find use may water long little very after words called just where most know".split())


def idioma(texto: str) -> str:
    """'spanish', 'english' o 'simple' (no se reconoce): el diccionario de Postgres para la búsqueda por palabras."""
    ws = re.findall(r"[a-záéíóúñü]+", texto.lower())[:300]
    es = sum(w in _ES for w in ws)
    en = sum(w in _EN for w in ws)
    if max(es, en) < 3:
        return "simple"
    return "spanish" if es >= en else "english"


def idioma_principal(idiomas: list[str]) -> str:
    return Counter(idiomas).most_common(1)[0][0] if idiomas else "simple"
