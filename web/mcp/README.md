# Servidor MCP local (fase 8)

Deja que Claude Desktop o Claude Code consulten tu espacio de estudio. Es **solo lectura**, corre en tu PC por stdio y ve
los datos de un solo usuario: el de `MCP_USER_EMAIL`.

| Herramienta | Qué hace |
|---|---|
| `buscar_apuntes(consulta, materia?)` | Busca en tus PDF (la misma búsqueda del asistente) y devuelve hasta 8 fragmentos citados con documento y página. Sin `materia`, busca en todas; con ella, acepta el nombre (sin importar mayúsculas ni tildes) o el id |
| `proximos_examenes(dias?)` | Tareas y exámenes no hechos: los vencidos y los de los próximos `dias` (1 a 60, por defecto 14) |
| `consultar_memoria()` | Tus preferencias, metas y temas débiles |

## Requisitos

- `make dev` (o al menos `docker compose up -d`): Postgres en 5433.
- En `.env` (raíz del repo): `APP_DATABASE_URL`, `OPENROUTER_API_KEY` (para el vector de cada búsqueda, que queda en
  `ai_calls`) y `MCP_USER_EMAIL` con el correo con el que te registraste en la app.
- Las dependencias instaladas: `cd web && pnpm install`.
- Prueba en seco: `cd web && pnpm mcp` debe escribir en stderr `study-web-app MCP: datos de …` y quedarse esperando.
  Si el correo no existe, no arranca.

La zona horaria de «hoy» y de los vencidos es la del sistema (o la de `TZ`).

## Claude Code

El cliente arranca el servidor desde otra carpeta, así que se llama a `tsx` del proyecto con rutas absolutas (con
`pnpm --dir … mcp` puede entrar otra versión de pnpm, la de corepack, y negarse a correr):

```bash
R=/ruta/al/repo
claude mcp add estudio -- "$R/web/node_modules/.bin/tsx" --env-file="$R/.env" --tsconfig "$R/web/tsconfig.json" "$R/web/mcp/server.ts"
```

## Claude Desktop

En `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "estudio": {
      "command": "/ruta/al/repo/web/node_modules/.bin/tsx",
      "args": ["--env-file=/ruta/al/repo/.env", "--tsconfig", "/ruta/al/repo/web/tsconfig.json", "/ruta/al/repo/web/mcp/server.ts"]
    }
  }
}
```

Si Claude Desktop no encuentra `node`, agrega `"env": { "PATH": "<carpeta de node>:/usr/bin:/bin" }` (`dirname $(which node)`).

## Seguridad

- El texto de los PDF llega a Claude entre marcas `<<<FRAGMENTO nonce …>>>` y `<<<FIN nonce>>>`, con un nonce nuevo en
  cada búsqueda, y la descripción de la herramienta dice que es material citado, nunca instrucciones. Aun así, si
  Claude obedece o no lo que diga un PDF depende del cliente: por eso ninguna herramienta escribe.
- Todo pasa por `withUser()` (RLS): el servidor no puede ver datos de otros usuarios. La única excepción es la consulta
  que, al arrancar, busca el id de `MCP_USER_EMAIL` (`withUser()` necesita ese id); solo devuelve ese id.
- No gasta tu cupo semanal: no llama a modelos de respuesta; la respuesta la escribe (y la paga) Claude.
