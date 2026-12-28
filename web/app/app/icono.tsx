/** Icono de trazo del estilo de la barra lateral. Decorativo: el nombre lo pone quien lo usa. */
export function Icono({ d, size = 15 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const CHAT = "M21 12a8 8 0 0 1-8 8H4l2-3.5A8 8 0 1 1 21 12Z";
export const PAGINA = "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6";
export const LAPIZ = "M4 20h4L19 9l-4-4L4 16zM14 6l4 4";
export const MARCADOR = "m9 14 7-10 4 3-7 10zM9 14l4 3-2 2H7zM4 21h16";
