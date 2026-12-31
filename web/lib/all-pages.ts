/** Todas las páginas de un listado (la API devuelve de 50 en 50 con next_cursor). */
export async function allPages<T>(list: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>) {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const r = await list(cursor);
    out.push(...r.items);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  return out;
}
