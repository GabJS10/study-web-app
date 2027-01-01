# Atril

App para leer tus libros, en PDF o en papel. Subrayas, tomas notas enlazadas, recuerdas lo leído con tarjetas y le preguntas a un asistente que responde solo con tus libros y cita la página.

![Lector de PDF con subrayados de colores, las notas al margen junto a su línea y el mapa de subrayados a la derecha](docs/capturas/lector.webp)

> Capturas reales de la app con una cuenta de demostración. El libro es *Don Quijote de la Mancha*, de dominio público.

## Qué hace

### Leer y subrayar

- Subrayados de cinco colores, y tú decides qué significa cada uno (idea, cita, duda…).
- La nota de cada subrayado aparece al margen, a la altura de su línea. El mapa de la derecha lleva a cualquier subrayado del libro.
- La hoja se puede leer en claro, sepia u oscuro.

![El mismo lector en tema oscuro](docs/capturas/oscuro.webp)

### Escribir en cuadernos

Cada cuaderno es de un libro, de una Sala o va suelto. Con `@` enlazas otro cuaderno, una nota, un PDF o un subrayado. Con `/` insertas diagramas Mermaid, fórmulas en LaTeX y los comandos de IA.

| Enlaces y diagramas | Fórmulas |
|---|---|
| ![Cuaderno con menciones a un libro y a un subrayado, y un diagrama](docs/capturas/pagina.webp) | ![Cuaderno de cálculo con fórmulas en LaTeX](docs/capturas/formulas.webp) |

### Retomar la lectura

Inicio te deja seguir leyendo donde ibas, con tu último subrayado al lado. Debajo están los demás libros en curso, tus favoritos y tus Salas, que agrupan libros: cada uno puede estar en varias o en ninguna.

Para añadir un libro, suelta el PDF en cualquier pantalla: la portada, el color y el autor salen del archivo. Los libros en papel también caben, y anotas a mano por qué página vas. Si le pones a un libro una fecha para terminarlo, Inicio te dice cuántas páginas al día te faltan.

![Inicio con el libro en curso y su último subrayado, los demás libros y las Salas](docs/capturas/inicio.webp)

### Recordar y buscar

- **Recordar:** tarjetas con repetición espaciada (FSRS), cada una con el libro y la página de donde sale.
- **Buscar** (<kbd>Ctrl</kbd>+<kbd>K</kbd>): cuadernos, notas, subrayados y el texto de los PDF.
- **Sesión de lectura** (un pomodoro) con ruidos de fondo, que se liga al libro abierto.

| Recordar | Buscar |
|---|---|
| ![Tarjeta con la respuesta a la vista, los botones para calificarla y el libro y la página de donde sale](docs/capturas/recordar.webp) | ![Ventana de búsqueda con resultados dentro de los PDF y su página](docs/capturas/buscar.webp) |

### Preguntar a la IA

- **Asistente:** busca en el libro abierto, en una Sala o en toda la biblioteca, responde con citas a la página y avisa si la respuesta no está en tus documentos. Es de solo lectura.
- **Comandos `/`:** resumir, explicar, mapa conceptual, tarjetas y quiz. Devuelven un borrador; tú decides si se guarda.
- **MCP:** Claude Desktop o Claude Code pueden consultar tus apuntes con un servidor local de solo lectura: ver [web/mcp/README.md](web/mcp/README.md).

La IA necesita tu propia clave de [OpenRouter](https://openrouter.ai/), que se pone en **Ajustes** y se guarda cifrada. Sin clave, todo lo demás funciona igual.

## Cómo está hecho

```mermaid
flowchart LR
  Nav["Navegador"] -->|"1. páginas y /api/v1"| Web["web/<br/>Next.js"]
  Web -->|"2. datos, con RLS por usuario"| PG[("Postgres + pgvector")]
  Web -->|"3. límites y caché"| Redis[("Redis")]
  Nav -->|"4. sube el PDF con una URL firmada"| S3[("S3")]
  Web -->|"5. PDF por procesar"| SQS[("SQS")]
  SQS -->|"6. mensaje"| Worker["worker/<br/>Python"]
  Worker -->|"7. lee el PDF"| S3
  Worker -->|"8. vectores"| OR["OpenRouter"]
  Worker -->|"9. texto y vectores"| PG
  Web -->|"10. respuestas"| OR
```

**Paso a paso:**

1. El navegador habla solo con la app de Next.js, que sirve las páginas y la API.
2. Cada consulta corre con Row Level Security: un usuario solo ve sus filas.
3. Redis guarda los límites de uso y la caché.
4. El PDF va directo a S3 con una URL firmada.
5. Al terminar la subida, la API deja un mensaje en la cola.
6. El worker toma el mensaje.
7. Descarga el PDF y extrae el texto de cada página.
8. Si el usuario tiene clave, pide los vectores (bge-m3) a OpenRouter.
9. Guarda el texto y los vectores.
10. El asistente busca los fragmentos en Postgres y pide la respuesta a OpenRouter.

| Parte | Tecnología |
|---|---|
| Web | Next.js, React, TypeScript, Tailwind, BlockNote, react-pdf, Drizzle, Better Auth |
| Worker | Python, pypdf, psycopg |
| Datos | Postgres 17 con pgvector, Redis, S3 y SQS |
| En local | AWS Emulator en lugar de AWS, con Docker Compose |

## Correrlo en local

Necesitas Docker, Node.js con [pnpm](https://pnpm.io/), [uv](https://docs.astral.sh/uv/) y `make`. Los comandos son para Linux, donde se desarrolla.

1. Instala las dependencias y crea tu `.env`:

   ```bash
   cp .env.example .env
   cd web && pnpm install && cd ..
   ```

2. Completa en `.env`:
   - `POSTGRES_PASSWORD` y `APP_DB_PASSWORD`: las eliges tú. Repítelas dentro de `DATABASE_URL` y `APP_DATABASE_URL`.
   - `BETTER_AUTH_SECRET` y `AI_KEYS_SECRET`: un valor distinto para cada una, con `openssl rand -hex 32`.

3. Solo la primera vez, levanta los servicios y crea las tablas:

   ```bash
   mkdir -p ~/.aws/emulator/9297
   docker compose up -d --wait
   make db-reset
   ```

   > ⚠️ `make db-reset` **borra la base de desarrollo** y la crea de nuevo. No lo repitas si ya tienes datos. Para aplicar una migración nueva sin perderlos: `make migrate F=web/db/migrations/<archivo>.sql` (guarda antes una copia en `web/.data/backups/`).

4. Arranca la app y, en otra terminal, el worker que procesa los PDF:

   ```bash
   make dev
   make worker
   ```

5. Abre <http://localhost:3000> y crea tu cuenta. En local no se envían correos: el enlace para elegir la contraseña sale en la terminal de `make dev`.

`make down` detiene los servicios sin borrar los datos.

## Pruebas

```bash
make test   # esquema SQL, vitest y pytest, en una base aparte
```

`make evals` mide al asistente con un examen de 20 preguntas. Gasta créditos de OpenRouter y necesita un libro que no está en el repo: ver [evals/README.md](evals/README.md).

## Más información

- [AGENTS.md](AGENTS.md): decisiones del stack y reglas del proyecto.
- [docs/plan-indice.md](docs/plan-indice.md): fases y sus planes.
- [docs/pendientes.md](docs/pendientes.md): deuda técnica conocida.
