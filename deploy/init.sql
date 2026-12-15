\set ON_ERROR_STOP on
\getenv app_password CORTEX_DB_PASSWORD
CREATE ROLE cortex LOGIN PASSWORD :'app_password';
CREATE EXTENSION vector WITH SCHEMA public;
GRANT USAGE, CREATE ON SCHEMA public TO cortex;
