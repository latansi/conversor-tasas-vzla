# TasaVzla — Conversor de Tasas Venezuela (BCV & Binance P2P)

Aplicación web PWA en React + Vite con funciones serverless en **Vercel** y persistencia/caché en **Supabase** para consultar en tiempo real las tasas del Banco Central de Venezuela (BCV) y Binance P2P (USDT/VES).

## Arquitectura (Vercel + Supabase)

- **Frontend (Vercel CDN)**: React 19 + Vite + Tailwind CSS servido desde `dist/`.
- **Backend Serverless (`api/`)**:
  - `GET /api/rates`: Obtiene la tasa BCV (scraping directo con respaldo en DolarApi) y Binance P2P (compra/venta filtrada por Pago Móvil y bancos venezolanos), con caché en Vercel Edge CDN (`s-maxage=120`) y respaldo persistente en Supabase.
  - `GET /api/history`: Histórico de los últimos 10 días del BCV con caché en Edge CDN (`s-maxage=3600`) y persistencia en Supabase.
  - **Cron diario (`vercel.json`)**: Ejecuta `/api/rates` todos los días a las 9:00 AM VET (`0 13 * * *`) para registrar la tasa diaria y mantener activo el proyecto gratuito de Supabase.
- **Base de datos (`supabase/schema.sql`)**:
  - `rates_cache`: última tasa válida de BCV y Binance P2P.
  - `rate_history`: histórico diario por fecha (`YYYY-MM-DD`).

## Despliegue en Vercel + Supabase (100% gratis)

### 1. Configurar Supabase
1. Crea un proyecto gratuito en [supabase.com](https://supabase.com).
2. Ve a **SQL Editor -> New Query**, pega el contenido de `supabase/schema.sql` y haz clic en **Run**.
3. Ve a **Project Settings -> API** y copia:
   - `Project URL` (`SUPABASE_URL`)
   - `service_role` secret key (`SUPABASE_SERVICE_ROLE_KEY`)
   - `anon` public key (`SUPABASE_ANON_KEY`)

### 2. Desplegar en Vercel
1. Sube estos cambios a tu repositorio en GitHub (`git push`).
2. En [vercel.com](https://vercel.com), haz clic en **Add New -> Project** e importa `conversor-tasas-vzla`.
3. En **Environment Variables**, agrega:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SUPABASE_ANON_KEY`
4. Haz clic en **Deploy**. Vercel detectará Vite y las funciones en `/api` automáticamente usando `vercel.json`.

> **Nota:** La aplicación también funciona en Vercel sin configurar Supabase (usando caché del CDN), y activa automáticamente la persistencia en base de datos en cuanto agregues las variables de entorno.

## Desarrollo Local

```bash
npm install
cp .env.example .env
npm run dev
```
