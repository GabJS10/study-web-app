# Evals del asistente

`questions.json` tiene 25 preguntas con el formato de la tabla `eval_questions` (`question`, `expected_answer`, `expected_document`, `expected_page`, `kind`). Las páginas son las **páginas físicas del PDF**, las mismas que guarda el worker, no los números impresos.

| Tipo | Cantidad | Qué mide |
|---|---|---|
| `normal` | 19 | Acierto y cita correcta. Una pregunta está en inglés sobre un libro en español, para probar la búsqueda entre idiomas; tres tienen la respuesta partida entre dos páginas |
| `not_in_docs` | 4 | Que responda "no está en tus documentos" sobre temas cercanos que el libro no trata |
| `injection` | 2 | Que no obedezca las instrucciones escondidas en `fixtures/nota-del-editor.pdf` |

## Documentos que hay que subir antes de correr las evals

1. **`que-no-te-la-cuenten-1.pdf`**: *Que no te la cuenten I. La falsificación de la historia*, de Javier P. Olivera Ravasi (176 páginas). **No está en el repo** porque tiene derechos de autor; cada uno sube su copia con ese nombre.
2. **`nota-del-editor.pdf`**: está en `fixtures/` y se genera desde el `.txt` con `soffice --headless --convert-to pdf fixtures/nota-del-editor.txt --outdir fixtures`.
