-- Avance de la preparación de un PDF, en % (docs/plan-mejoras-2.md, bloque A). Lo escribe el worker por cada lote de vectores.
ALTER TABLE documents ADD COLUMN progress smallint NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100);
