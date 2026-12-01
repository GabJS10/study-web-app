-- Costos de IA con 10 decimales: un vector de bge-m3 cuesta ~1e-7 USD y con 6 decimales se guardaba como 0.
ALTER TABLE ai_calls ALTER COLUMN cost_usd TYPE numeric(16, 10);
ALTER TABLE eval_runs ALTER COLUMN total_cost_usd TYPE numeric(16, 10);
