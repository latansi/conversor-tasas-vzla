-- Esquema de base de datos para TasaVzla en Supabase (PostgreSQL)
-- Ejecuta este script una sola vez en: Supabase Dashboard -> SQL Editor -> New Query -> Run

-- 1. Tabla de caché persistente para las tasas actuales (BCV y Binance P2P)
create table if not exists public.rates_cache (
  id integer primary key check (id = 1),
  bcv_price numeric(12, 4) not null,
  bcv_last_update timestamptz not null default now(),
  binance_buy numeric(12, 4) not null,
  binance_sell numeric(12, 4) not null,
  binance_avg numeric(12, 4) not null,
  binance_last_update timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Tabla de histórico diario de tasas
create table if not exists public.rate_history (
  date_key text primary key, -- Formato YYYY-MM-DD
  fecha text not null,       -- Formato DD/MM para el gráfico
  bcv numeric(12, 4) not null,
  binance_avg numeric(12, 4),
  updated_at timestamptz not null default now()
);

-- Índice para ordenar rápidamente los últimos días
create index if not exists idx_rate_history_date_key_desc
  on public.rate_history (date_key desc);

-- Habilitar Row Level Security (RLS)
alter table public.rates_cache enable row level security;
alter table public.rate_history enable row level security;

-- Política de solo lectura pública (las escrituras se hacen desde Vercel con SUPABASE_SERVICE_ROLE_KEY)
drop policy if exists "Lectura publica de rates_cache" on public.rates_cache;
create policy "Lectura publica de rates_cache"
  on public.rates_cache
  for select
  using (true);

drop policy if exists "Lectura publica de rate_history" on public.rate_history;
create policy "Lectura publica de rate_history"
  on public.rate_history
  for select
  using (true);
