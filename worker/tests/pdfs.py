"""PDFs sintéticos para las pruebas (nunca PDFs con derechos de autor en el repo)."""

import io

from pypdf import PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


def con_texto(paginas: list[str]) -> bytes:
    """Un PDF con una página por texto (las líneas se cortan cada 12 palabras para que quepan)."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    for texto in paginas:
        y = 800
        ws = texto.split()
        for i in range(0, len(ws), 12):
            c.drawString(40, y, " ".join(ws[i : i + 12]))
            y -= 12
            if y < 40:  # shortcut: se pierde texto que no cabe en la hoja; las pruebas usan páginas cortas
                break
        c.showPage()
    c.save()
    return buf.getvalue()


def en_blanco(n: int = 2) -> bytes:
    """Como un PDF escaneado: páginas sin texto extraíble."""
    w = PdfWriter()
    for _ in range(n):
        w.add_blank_page(width=595, height=842)
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()
