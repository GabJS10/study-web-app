"use client";

// error.tsx no cubre el layout de su propio segmento: este, en la raíz, atrapa lo que falle en el layout de /app
// (la sesión, por ejemplo). Es la misma página, con Reintentar.
export { default } from "./app/error";
