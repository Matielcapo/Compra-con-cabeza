-- Inicialización base de extensiones PostgreSQL requeridas por la plataforma.
-- También se garantizan en la primera migración para reproducibilidad en cualquier entorno.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
