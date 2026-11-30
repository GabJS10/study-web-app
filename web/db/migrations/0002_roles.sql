-- Rol con el que se conectan la app y el worker. No es dueño de las tablas y no tiene
-- BYPASSRLS, así que Row Level Security siempre aplica. Las migraciones corren como study_owner.
-- La contraseña viene de la variable de entorno APP_DB_PASSWORD (psql \getenv); si falta, falla.
-- Los roles son de todo el clúster: este archivo se puede aplicar en varias bases (study, study_test).

\getenv app_password APP_DB_PASSWORD

SELECT 'CREATE ROLE study_app' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'study_app') \gexec
ALTER ROLE study_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD :'app_password';

GRANT CONNECT ON DATABASE :"DBNAME" TO study_app;
GRANT USAGE ON SCHEMA public TO study_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO study_app;
-- Catálogo fijo: agregar un sonido es una migración, no algo que haga la app.
REVOKE INSERT, UPDATE, DELETE ON sounds FROM study_app;
