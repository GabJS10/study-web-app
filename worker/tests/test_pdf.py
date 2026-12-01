import pytest

from worker.pdf import PdfSinTexto, fragmentos, idioma, paginas

from .pdfs import con_texto, en_blanco

palabras = lambda n, p="w": " ".join(f"{p}{i}" for i in range(n))  # noqa: E731


def test_fragmentos_de_500_con_50_de_solape_dentro_de_la_pagina():
    partes = fragmentos([palabras(950)])
    assert [p for p, _ in partes] == [1, 1]  # 0–499 y 450–949
    a, b = partes[0][1].split(), partes[1][1].split()
    assert len(a) == 500 and a[-50:] == b[:50]  # el siguiente repite las últimas 50
    assert partes[-1][1].split()[-1] == "w949"  # no se pierde el final
    assert len(fragmentos([palabras(1000)])) == 3  # 0–499, 450–949, 900–999


def test_una_pagina_corta_no_se_mezcla_con_la_siguiente():
    partes = fragmentos([palabras(10, "a"), palabras(20, "b"), "", palabras(500, "c")])
    assert [(p, len(t.split())) for p, t in partes] == [(1, 10), (2, 20), (4, 500)]


def test_pagina_de_exactamente_500_es_un_solo_fragmento():
    assert len(fragmentos([palabras(500)])) == 1


def test_extrae_el_texto_de_cada_pagina():
    textos = paginas(con_texto(["Punto de equilibrio", "Costos fijos"]))
    assert len(textos) == 2 and "equilibrio" in textos[0] and "fijos" in textos[1]


def test_pdf_sin_texto_es_escaneado():
    with pytest.raises(PdfSinTexto, match="escaneado"):
        paginas(en_blanco())


@pytest.mark.parametrize(
    ("texto", "esperado"),
    [
        ("El punto de equilibrio es el nivel de ventas en el que la empresa no gana ni pierde", "spanish"),
        ("The break-even point is the level of sales at which the company neither gains nor loses", "english"),
        ("E = mc2 x y z 42", "simple"),
    ],
)
def test_idioma(texto, esperado):
    assert idioma(texto) == esperado
