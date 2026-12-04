-- Esquema de base de datos para TasaVzla en Supabase (PostgreSQL)
-- Ejecuta este script en: Supabase Dashboard -> SQL Editor -> New Query -> Run

-- 1. Tabla de caché persistente para las tasas actuales (BCV USD, BCV EUR, Próximo Día Hábil y Binance P2P)
create table if not exists public.rates_cache (
  id integer primary key check (id = 1),
  bcv_price numeric(12, 4) not null,
  bcv_last_update timestamptz not null default now(),
  bcv_fecha_valor text,
  bcv_fecha_valor_label text,
  bcv_change_percent numeric(8, 4),
  bcv_eur_price numeric(12, 4),
  bcv_eur_last_update timestamptz,
  bcv_eur_change_percent numeric(8, 4),
  bcv_next_usd numeric(12, 4),
  bcv_next_eur numeric(12, 4),
  bcv_next_fecha_valor text,
  bcv_next_fecha_valor_label text,
  bcv_next_is_published boolean default false,
  bcv_next_last_update timestamptz,
  binance_buy numeric(12, 4) not null,
  binance_sell numeric(12, 4) not null,
  binance_avg numeric(12, 4) not null,
  binance_change_percent numeric(8, 4),
  binance_last_update timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Migración segura si la tabla rates_cache ya existía previamente
alter table public.rates_cache add column if not exists bcv_fecha_valor text;
alter table public.rates_cache add column if not exists bcv_fecha_valor_label text;
alter table public.rates_cache add column if not exists bcv_change_percent numeric(8, 4);
alter table public.rates_cache add column if not exists bcv_eur_price numeric(12, 4);
alter table public.rates_cache add column if not exists bcv_eur_last_update timestamptz;
alter table public.rates_cache add column if not exists bcv_eur_change_percent numeric(8, 4);
alter table public.rates_cache add column if not exists bcv_next_usd numeric(12, 4);
alter table public.rates_cache add column if not exists bcv_next_eur numeric(12, 4);
alter table public.rates_cache add column if not exists bcv_next_fecha_valor text;
alter table public.rates_cache add column if not exists bcv_next_fecha_valor_label text;
alter table public.rates_cache add column if not exists bcv_next_is_published boolean default false;
alter table public.rates_cache add column if not exists bcv_next_last_update timestamptz;
alter table public.rates_cache add column if not exists binance_change_percent numeric(8, 4);

-- 2. Tabla de histórico diario de tasas
create table if not exists public.rate_history (
  date_key text primary key, -- Formato YYYY-MM-DD
  fecha text not null,       -- Formato DD/MM para el gráfico
  bcv numeric(12, 4) not null,
  bcv_eur numeric(12, 4),
  binance_avg numeric(12, 4),
  updated_at timestamptz not null default now()
);

-- Migración segura si la tabla rate_history ya existía previamente
alter table public.rate_history add column if not exists bcv_eur numeric(12, 4);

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
