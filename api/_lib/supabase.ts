export interface CachedRates {
  bcv: { price: number; last_update: string };
  binance: { buy: number; sell: number; avg: number; last_update: string };
}

export interface HistoryPoint {
  date_key?: string;
  fecha: string;
  bcv: number;
  binance_avg?: number | null;
}

interface RatesCacheRow {
  id: number;
  bcv_price: number;
  bcv_last_update: string;
  binance_buy: number;
  binance_sell: number;
  binance_avg: number;
  binance_last_update: string;
  updated_at: string;
}

interface RateHistoryRow {
  date_key: string;
  fecha: string;
  bcv: number;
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

async function supabaseFetch<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH";
    body?: unknown;
    useWriteKey?: boolean;
    prefer?: string;
  } = {}
): Promise<T | null> {
  const cfg = getSupabaseConfig();
  const key = options.useWriteKey ? cfg.writeKey : cfg.readKey;

  if (!cfg.url || !key) {
    return null;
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
      console.error(`Supabase REST error (${res.status}) on ${path}:`, errorText);
      return null;
    }

    const text = await res.text();
    if (!text) return null;
    return JSON.parse(text) as T;
  } catch (error: any) {
    console.error(`Supabase request failed on ${path}:`, error?.message ?? error);
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function readRatesFromSupabase(): Promise<{
  rates: CachedRates;
  updatedAtMs: number;
} | null> {
  const rows = await supabaseFetch<RatesCacheRow[]>(
    "rates_cache?id=eq.1&select=id,bcv_price,bcv_last_update,binance_buy,binance_sell,binance_avg,binance_last_update,updated_at"
  );

  const row = rows?.[0];
  if (!row) return null;

  return {
    rates: {
      bcv: {
        price: Number(row.bcv_price),
        last_update: row.bcv_last_update,
      },
      binance: {
        buy: Number(row.binance_buy),
        sell: Number(row.binance_sell),
        avg: Number(row.binance_avg),
        last_update: row.binance_last_update,
      },
    },
    updatedAtMs: Date.parse(row.updated_at) || 0,
  };
}

export async function saveRatesToSupabase(rates: CachedRates): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg.canWrite) return;

  const nowIso = new Date().toISOString();
  await supabaseFetch("rates_cache?on_conflict=id", {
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
}

export async function readHistoryFromSupabase(limit = 10): Promise<{
  points: HistoryPoint[];
  latestUpdatedAtMs: number;
} | null> {
  const rows = await supabaseFetch<RateHistoryRow[]>(
    `rate_history?select=date_key,fecha,bcv,binance_avg,updated_at&order=date_key.desc&limit=${limit}`
  );

  if (!rows || rows.length === 0) return null;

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
      binance_avg: row.binance_avg !== null ? Number(row.binance_avg) : null,
    }));

  return { points, latestUpdatedAtMs };
}

export async function saveHistoryToSupabase(points: HistoryPoint[]): Promise<void> {
  const cfg = getSupabaseConfig();
  if (!cfg.canWrite || points.length === 0) return;

  const nowIso = new Date().toISOString();
  const valid = points.filter((p) => p.date_key && p.bcv > 0);
  if (valid.length === 0) return;

  const withBinance = valid
    .filter((p) => p.binance_avg != null)
    .map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      binance_avg: Number(p.binance_avg!.toFixed(4)),
      updated_at: nowIso,
    }));

  const bcvOnly = valid
    .filter((p) => p.binance_avg == null)
    .map((p) => ({
      date_key: p.date_key!,
      fecha: p.fecha,
      bcv: Number(p.bcv.toFixed(4)),
      updated_at: nowIso,
    }));

  if (bcvOnly.length > 0) {
    await supabaseFetch("rate_history?on_conflict=date_key", {
      method: "POST",
      useWriteKey: true,
      prefer: "resolution=merge-duplicates,return=minimal",
      body: bcvOnly,
    });
  }

  if (withBinance.length > 0) {
    await supabaseFetch("rate_history?on_conflict=date_key", {
      method: "POST",
      useWriteKey: true,
      prefer: "resolution=merge-duplicates,return=minimal",
      body: withBinance,
    });
  }
}
