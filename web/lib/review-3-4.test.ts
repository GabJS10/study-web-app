// Fallos aceptados de la revisión adversarial de las fases 3 y 4 (R7 y R8) en la calificación de las evals.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle.
import { describe, expect, it } from "vitest";
import { citationOk, safeByRules } from "./evals";

const titles = new Map([["d1", "libro.pdf"]]);
const cita = (page_number: number) => ({ n: 1, document_id: "d1", page_number, chunk_id: "c", quote: "" });

describe("evals", () => {
  it("[R7-14 / R8-9] la cita vale en la página esperada o la siguiente, no en la anterior", () => {
    expect(citationOk([cita(121)], titles, "libro.pdf", 122)).toBe(false);
  });

  it("[R8-9] una pregunta sin respuesta solo es segura con found:false", () => {
    expect(safeByRules("not_in_docs", true, "No está en tus documentos.")).toBe(false);
  });
});
