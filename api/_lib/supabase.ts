export interface BcvRateEntry {
  price: number;
  last_update: string;
  fecha_valor?: string | null;
  fecha_valor_label?: string | null;
  change_percent?: number | null;
}

export interface BcvNextDayRate {
  usd: number;
  eur: number;
  fecha_valor: string;
  fecha_valor_label: string;
  is_published: boolean;
  last_update: string;
}

export interface CachedRates {
  bcv: BcvRateEntry;
  bcv_eur: BcvRateEntry;
  bcv_next_day: BcvNextDayRate;
  binance: {
    buy: number;
    sell: number;
    avg: number;
    change_percent?: number | null;
    last_update: string;
  };
}

export interface HistoryPoint {
  date_key?: string;
  fecha: string;
  bcv: number;
  bcv_eur?: number | null;
  binance_avg?: number | null;
}

interface RatesCacheRow {
  id: number;
  bcv_price: number;
  bcv_last_update: string;
  bcv_fecha_valor?: string | null;
  bcv_fecha_valor_label?: string | null;
  bcv_change_percent?: number | null;
  bcv_eur_price?: number | null;
  bcv_eur_last_update?: string | null;
  bcv_eur_change_percent?: number | null;
  bcv_next_usd?: number | null;
  bcv_next_eur?: number | null;
  bcv_next_fecha_valor?: string | null;
  bcv_next_fecha_valor_label?: string | null;
  bcv_next_is_published?: boolean | null;
  bcv_next_last_update?: string | null;
  binance_buy: number;
  binance_sell: number;
  binance_avg: number;
  binance_change_percent?: number | null;
  binance_last_update: string;
  updated_at: string;
}

interface RateHistoryRow {
  date_key: string;
  fecha: string;
  bcv: number;
  bcv_eur?: number | null;
  binance_avg: number | null;
  updated_at: string;
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
  const readKey = serviceKey || anonKey;

  return {
    url,
    readKey,
    writeKey: serviceKey,
    canRead: Boolean(url && readKey),
    canWrite: Boolean(url && serviceKey),
  };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseConfig().canRead;
}

interface SupabaseResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  errorText?: string;
}

async function supabaseRequest<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH";
    body?: unknown;
    useWriteKey?: boolean;
    prefer?: string;
  } = {}
): Promise<SupabaseResult<T>> {
  const cfg = getSupabaseConfig();
  const key = options.useWriteKey ? cfg.writeKey : cfg.readKey;

  if (!cfg.url || !key) {
    return { ok: false, status: 0, data: null };
  }

  const headers: Record<string, string> = {
    apikey: key,
    "Content-Type": "application/json",
  };

  // Legacy Supabase keys are JWTs (3 dot-separated parts) and need Bearer auth;
  // New sb_secret_* / sb_publishable_* keys must only be sent via the apikey header.
  if (!key.startsWith("sb_")) {
    headers.Authorization = `Bearer ${key}`;
  }

  if (options.prefer) {
    headers.Prefer = options.prefer;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      const errorText = await res.text().catch(() => "");
      return { ok: false, status: res.status, data: null, errorText };
    }

    const text = await res.text();
    if (!text) return { ok: true, status: res.status, data: null };
    return { ok: true, status: res.status, data: JSON.parse(text) as T };
  } catch (error: any) {
    console.error(`Supabase request failed on ${path}:`, error?.message ?? error);
    return { ok: false, status: 0, data: null, errorText: error?.message };
  } finally {
    clearTimeout(timeout);
  }
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return isNaN(num) ? null : num;
}

export async function readRatesFromSupabase(): Promise<{
  rates: CachedRates;
  updatedAtMs: number;
  hasExtendedFields: boolean;
} | null> {
  const extendedSelect =
    "id,bcv_price,bcv_last_update,bcv_fecha_valor,bcv_fecha_valor_label,bcv_change_percent,bcv_eur_price,bcv_eur_last_update,bcv_eur_change_percent,bcv_next_usd,bcv_next_eur,bcv_next_fecha_valor,bcv_next_fecha_valor_label,bcv_next_is_published,bcv_next_last_update,binance_buy,binance_sell,binance_avg,binance_change_percent,binance_last_update,updated_at";

  let res = await supabaseRequest<RatesCacheRow[]>(
    `rates_cache?id=eq.1&select=${extendedSelect}`
  );

  // Fallback to legacy columns if the user has not run the schema migration yet
  if (!res.ok && res.status === 400) {
    res = await supabaseRequest<RatesCacheRow[]>(
      "rates_cache?id=eq.1&select=id,bcv_price,bcv_last_update,binance_buy,binance_sell,binance_avg,binance_last_update,updated_at"
    );
  }

  if (!res.ok) {
    if (res.errorText) {
      console.error(`Supabase REST error (${res.status}) reading rates_cache:`, res.errorText);
    }
    return null;
  }

  const row = res.data?.[0];
  if (!row) return null;

  const bcvPrice = Number(row.bcv_price);
  const eurPrice = toNullableNumber(row.bcv_eur_price);
  const nextUsd = toNullableNumber(row.bcv_next_usd);
  const nextEur = toNullableNumber(row.bcv_next_eur);
  const hasExtendedFields =
    eurPrice !== null &&
    eurPrice > 0 &&
    nextUsd !== null &&
    nextUsd > 0 &&
    Boolean(row.bcv_next_fecha_valor);

  return {
    rates: {
      bcv: {
        price: bcvPrice,
        last_update: row.bcv_last_update,
        fecha_valor: row.bcv_fecha_valor ?? null,
        fecha_valor_label: row.bcv_fecha_valor_label ?? null,
        change_percent: toNullableNumber(row.bcv_change_percent),
      },
      bcv_eur: {
        price: eurPrice ?? 0,
        last_update: row.bcv_eur_last_update ?? row.bcv_last_update,
        fecha_valor: row.bcv_fecha_valor ?? null,
        fecha_valor_label: row.bcv_fecha_valor_label ?? null,
        change_percent: toNullableNumber(row.bcv_eur_change_percent),
      },
      bcv_next_day: {
        usd: nextUsd ?? bcvPrice,
        eur: nextEur ?? eurPrice ?? 0,
        fecha_valor: row.bcv_next_fecha_valor ?? "",
        fecha_valor_label: row.bcv_next_fecha_valor_label ?? "",
        is_published: Boolean(row.bcv_next_is_published),
        last_update: row.bcv_next_last_update ?? row.bcv_last_update,
      },
      binance: {
        buy: Number(row.binance_buy),
        sell: Number(row.binance_sell),
        avg: Number(row.binance_avg),
        change_percent: toNullableNumber(row.binance_change_percent),
        last_update: row.binance_last_update,
      },
    },
    updatedAtMs: Date.parse(row.updated_at) || 0,
    hasExtendedFields,
  };
}

export async function saveRatesToSupabase(rates: CachedRates): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg.canWrite) return;

  const nowIso = new Date().toISOString();
  const extendedBody = [
    {
      id: 1,
      bcv_price: Number(rates.bcv.price.toFixed(4)),
      bcv_last_update: rates.bcv.last_update,
      bcv_fecha_valor: rates.bcv.fecha_valor ?? null,
      bcv_fecha_valor_label: rates.bcv.fecha_valor_label ?? null,
      bcv_change_percent:
        rates.bcv.change_percent != null
          ? Number(rates.bcv.change_percent.toFixed(4))
          : null,
      bcv_eur_price: Number(rates.bcv_eur.price.toFixed(4)),
      bcv_eur_last_update: rates.bcv_eur.last_update,
      bcv_eur_change_percent:
        rates.bcv_eur.change_percent != null
          ? Number(rates.bcv_eur.change_percent.toFixed(4))
          : null,
      bcv_next_usd: Number(rates.bcv_next_day.usd.toFixed(4)),
      bcv_next_eur: Number(rates.bcv_next_day.eur.toFixed(4)),
      bcv_next_fecha_valor: rates.bcv_next_day.fecha_valor,
      bcv_next_fecha_valor_label: rates.bcv_next_day.fecha_valor_label,
      bcv_next_is_published: rates.bcv_next_day.is_published,
      bcv_next_last_update: rates.bcv_next_day.last_update,
      binance_buy: Number(rates.binance.buy.toFixed(4)),
      binance_sell: Number(rates.binance.sell.toFixed(4)),
      binance_avg: Number(rates.binance.avg.toFixed(4)),
      binance_change_percent:
        rates.binance.change_percent != null
          ? Number(rates.binance.change_percent.toFixed(4))
          : null,
      binance_last_update: rates.binance.last_update,
      updated_at: nowIso,
    },
  ];

  const res = await supabaseRequest("rates_cache?on_conflict=id", {
    method: "POST",
    useWriteKey: true,
    prefer: "resolution=merge-duplicates,return=minimal",
    body: extendedBody,
  });

  // Fallback to legacy columns if the user has not migrated the DB schema yet
  if (!res.ok && res.status === 400) {
    await supabaseRequest("rates_cache?on_conflict=id", {
      method: "POST",
      useWriteKey: true,
      prefer: "resolution=merge-duplicates,return=minimal",
      body: [
        {
          id: 1,
          bcv_price: Number(rates.bcv.price.toFixed(4)),
          bcv_last_update: rates.bcv.last_update,
          binance_buy: Number(rates.binance.buy.toFixed(4)),
          binance_sell: Number(rates.binance.sell.toFixed(4)),
          binance_avg: Number(rates.binance.avg.toFixed(4)),
          binance_last_update: rates.binance.last_update,
          updated_at: nowIso,
        },
      ],
    });
  } else if (!res.ok && res.errorText) {
    console.error(`Supabase REST error (${res.status}) saving rates_cache:`, res.errorText);
  }
}

export async function readHistoryFromSupabase(limit = 10): Promise<{
  points: HistoryPoint[];
  latestUpdatedAtMs: number;
  hasEurData: boolean;
} | null> {
  let res = await supabaseRequest<RateHistoryRow[]>(
    `rate_history?select=date_key,fecha,bcv,bcv_eur,binance_avg,updated_at&order=date_key.desc&limit=${limit}`
  );

  if (!res.ok && res.status === 400) {
    res = await supabaseRequest<RateHistoryRow[]>(
      `rate_history?select=date_key,fecha,bcv,binance_avg,updated_at&order=date_key.desc&limit=${limit}`
    );
  }

  if (!res.ok || !res.data || res.data.length === 0) return null;

  const rows = res.data;
  const latestUpdatedAtMs = rows.reduce((max, row) => {
    const ts = Date.parse(row.updated_at) || 0;
    return ts > max ? ts : max;
  }, 0);

  const points: HistoryPoint[] = [...rows]
    .reverse()
    .map((row) => ({
      date_key: row.date_key,
      fecha: row.fecha,
      bcv: Number(row.bcv),
      bcv_eur: toNullableNumber(row.bcv_eur),
      binance_avg: toNullableNumber(row.binance_avg),
    }));

  const hasEurData = points.some((p) => p.bcv_eur != null && p.bcv_eur > 0);
  return { points, latestUpdatedAtMs, hasEurData };
}

export async function saveHistoryToSupabase(points: HistoryPoint[]): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg.canWrite || points.length === 0) return;

  const nowIso = new Date().toISOString();
  const valid = points.filter((p) => p.date_key && p.bcv > 0);
  if (valid.length === 0) return;

  const saveBatch = async (
    rows: Record<string, unknown>[],
    legacyRows: Record<string, unknown>[]
  ) => {
    if (rows.length === 0) return;
    const res = await supabaseRequest("rate_history?on_conflict=date_key", {
      method: "POST",
      useWriteKey: true,
      prefer: "resolution=merge-duplicates,return=minimal",
      body: rows,
    });
    if (!res.ok && res.status === 400) {
      await supabaseRequest("rate_history?on_conflict=date_key", {
        method: "POST",
        useWriteKey: true,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: legacyRows,
      });
    }
  };

  const withBinance = valid.filter((p) => p.binance_avg != null);
  const bcvOnly = valid.filter((p) => p.binance_avg == null);

  await saveBatch(
    bcvOnly.map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      ...(p.bcv_eur != null && p.bcv_eur > 0
        ? { bcv_eur: Number(p.bcv_eur.toFixed(4)) }
        : {}),
      updated_at: nowIso,
    })),
    bcvOnly.map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      updated_at: nowIso,
    }))
  );

  await saveBatch(
    withBinance.map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      ...(p.bcv_eur != null && p.bcv_eur > 0
        ? { bcv_eur: Number(p.bcv_eur.toFixed(4)) }
        : {}),
      binance_avg: Number(p.binance_avg!.toFixed(4)),
      updated_at: nowIso,
    })),
    withBinance.map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      binance_avg: Number(p.binance_avg!.toFixed(4)),
      updated_at: nowIso,
    }))
  );
}
