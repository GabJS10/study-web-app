"""Clave de OpenRouter de cada estudiante: la cifra web/lib/ai-key.ts (AES-256-GCM) y aquí solo se lee."""

import os
import re

import psycopg
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from .embed import ClaveRechazada


def secreto() -> bytes:
    s = os.environ.get("AI_KEYS_SECRET", "")
    if not re.fullmatch(r"[0-9a-fA-F]{64}", s):
        raise SystemExit("Falta AI_KEYS_SECRET en .env (64 caracteres hexadecimales: `openssl rand -hex 32`), el mismo de la web.")
    return bytes.fromhex(s)


def descifrar(user_id: str, datos: bytes) -> str:
    """nonce (12) + texto cifrado + etiqueta (16), con el user_id autenticado."""
    try:
        return AESGCM(secreto()).decrypt(datos[:12], datos[12:], user_id.encode()).decode()
    except InvalidTag:
        raise ClaveRechazada("Tu clave de OpenRouter guardada ya no se puede leer. Vuelve a ponerla en tu Perfil de estudio.") from None


def clave_cifrada(conn: psycopg.Connection, user_id: str) -> bytes | None:
    """La clave vigente, sin descifrar, o None si no tiene. Cambia en cada guardado, aunque la clave sea la misma.
    Dentro de una transacción con app.user_id puesto (RLS)."""
    fila = conn.execute("select encrypted from ai_keys where user_id = %s", (user_id,)).fetchone()
    return fila[0] if fila else None
