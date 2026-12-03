import https from "https";
import {
  type CachedRates,
  type HistoryPoint,
  readHistoryFromSupabase,
  readRatesFromSupabase,
  saveHistoryToSupabase,
  saveRatesToSupabase,
} from "./supabase.js";

export type { CachedRates, HistoryPoint };

const DEFAULT_RATES: CachedRates = {
  bcv: { price: 45.8, last_update: new Date().toISOString() },
  binance: { buy: 46.2, sell: 46.8, avg: 46.5, last_update: new Date().toISOString() },
};

let memoryCache: CachedRates = { ...DEFAULT_RATES };
let memoryHistory: HistoryPoint[] = [];
let lastRatesFetchTime = 0;
let lastHistoryFetchTime = 0;

const RATES_TTL = 2 * 60 * 1000; // 2 minutes
const HISTORY_TTL = 60 * 60 * 1000; // 1 hour

function getVenezuelaDateParts(date = new Date()): { dateKey: string; fecha: string } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Caracas",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const dateKey = formatter.format(date); // YYYY-MM-DD
  const [, month, day] = dateKey.split("-");
  return { dateKey, fecha: `${day}/${month}` };
}

function scrapeBcvOfficial(): Promise<number | null> {
  return new Promise((resolve) => {
    const options = {
      hostname: "www.bcv.org.ve",
      port: 443,
      path: "/",
      method: "GET",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      agent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 5500,
    };

    const req = https.request(options, (res) => {
      if (res.statusCode !== 200) {
        resolve(null);
        return;
      }

      let data = "";
      res.on("data", (chunk) => {
        data += chunk;
      });

      res.on("end", () => {
        const match = data.match(/id=["']dolar["'][^]*?<strong>([^]*?)<\/strong>/i);
        if (match && match[1]) {
          const priceStr = match[1].replace(/\s+/g, "").replace(/,/g, ".");
          const price = parseFloat(priceStr);
          if (!isNaN(price) && price > 0) {
            resolve(price);
            return;
          }
        }
        resolve(null);
      });
    });

    req.on("error", (e) => {
      console.error("Direct BCV scrape request error:", e.message);
      resolve(null);
    });

    req.on("timeout", () => {
      req.destroy();
      console.error("Direct BCV scrape timeout");
      resolve(null);
    });

    req.end();
  });
}

async function fetchJsonWithTimeout(url: string, init?: RequestInit, timeoutMs = 6000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} on ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBcvRate(): Promise<{ price: number; last_update: string }> {
  try {
    const officialPrice = await scrapeBcvOfficial();
    if (officialPrice !== null) {
      return { price: officialPrice, last_update: new Date().toISOString() };
    }
  } catch (e: any) {
    console.error("Direct BCV scrape exception:", e?.message ?? e);
  }

  const data = await fetchJsonWithTimeout("https://ve.dolarapi.com/v1/dolares/oficial");
  const price = Number(data?.promedio || data?.venta || data?.compra);
  if (!price || isNaN(price)) {
    throw new Error("Invalid BCV rate from DolarApi");
  }
  return {
    price,
    last_update: data?.fechaActualizacion || new Date().toISOString(),
  };
}

async function fetchBinancePrices(tradeType: "BUY" | "SELL"): Promise<number[]> {
  const data = await fetchJsonWithTimeout(
    "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        asset: "USDT",
        fiat: "VES",
        tradeType,
        page: 1,
        rows: 10,
        payTypes: ["PagoMovil", "Banesco", "BancoDeVenezuela", "Mercantil"],
      }),
    }
  );

  const prices: number[] =
    data?.data
      ?.map((x: any) => parseFloat(x?.adv?.price))
      .filter((n: number) => !isNaN(n) && n > 0) || [];

  if (prices.length === 0) {
    throw new Error(`Empty Binance ${tradeType} prices`);
  }

  return prices;
}

function getTopAverage(sorted: number[], fallback: number): number {
  if (sorted.length === 0) return fallback;
  const top = sorted.slice(0, 3);
  return top.reduce((acc, val) => acc + val, 0) / top.length;
}

export async function getRates(forceRefresh = false): Promise<CachedRates> {
  const now = Date.now();

  // 1. Check warm serverless instance memory cache
  if (!forceRefresh && lastRatesFetchTime > 0 && now - lastRatesFetchTime < RATES_TTL) {
    return memoryCache;
  }

  // 2. Check persistent Supabase cache (shared across all serverless instances)
  let baseline: CachedRates = memoryCache;
  const supabaseCached = await readRatesFromSupabase();
  if (supabaseCached) {
    baseline = supabaseCached.rates;
    memoryCache = supabaseCached.rates;
    if (!forceRefresh && now - supabaseCached.updatedAtMs < RATES_TTL) {
      lastRatesFetchTime = supabaseCached.updatedAtMs;
      return supabaseCached.rates;
    }
  }

  // 3. Fetch live sources independently so one failure does not break the others
  const [bcvResult, buyResult, sellResult] = await Promise.allSettled([
    fetchBcvRate(),
    fetchBinancePrices("BUY"),
    fetchBinancePrices("SELL"),
  ]);

  const bcv =
    bcvResult.status === "fulfilled" ? bcvResult.value : baseline.bcv;

  const buyPrices =
    buyResult.status === "fulfilled"
      ? [...buyResult.value].sort((a, b) => b - a)
      : [];
  const sellPrices =
    sellResult.status === "fulfilled"
      ? [...sellResult.value].sort((a, b) => a - b)
      : [];

  const avgBuy =
    buyPrices.length > 0 ? getTopAverage(buyPrices, baseline.binance.buy) : baseline.binance.buy;
  const avgSell =
    sellPrices.length > 0 ? getTopAverage(sellPrices, baseline.binance.sell) : baseline.binance.sell;
  const binanceAvg = (avgBuy + avgSell) / 2;
  const binanceUpdated =
    buyPrices.length > 0 || sellPrices.length > 0
      ? new Date().toISOString()
      : baseline.binance.last_update;

  const freshRates: CachedRates = {
    bcv,
    binance: {
      buy: avgBuy,
      sell: avgSell,
      avg: binanceAvg,
      last_update: binanceUpdated,
    },
  };

  const anyLiveSuccess =
    bcvResult.status === "fulfilled" ||
    buyResult.status === "fulfilled" ||
    sellResult.status === "fulfilled";

  memoryCache = freshRates;
  if (anyLiveSuccess) {
    lastRatesFetchTime = now;

    // Persist latest rates & today's snapshot in Supabase
    const { dateKey, fecha } = getVenezuelaDateParts();
    await Promise.allSettled([
      saveRatesToSupabase(freshRates),
      saveHistoryToSupabase([
        {
          date_key: dateKey,
          fecha,
          bcv: freshRates.bcv.price,
          binance_avg: freshRates.binance.avg,
        },
      ]),
    ]);
  }

  return freshRates;
}

function buildFallbackHistory(bcvRate: number): HistoryPoint[] {
  const offsets = [-0.35, -0.28, -0.28, -0.2, -0.15, -0.1, -0.05, 0];
  const today = new Date();
  return offsets.map((offset, idx) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (offsets.length - 1 - idx));
    const { dateKey, fecha } = getVenezuelaDateParts(d);
    return {
      date_key: dateKey,
      fecha,
      bcv: Number((bcvRate + offset).toFixed(2)),
    };
  });
}

export async function getHistory(forceRefresh = false): Promise<HistoryPoint[]> {
  const now = Date.now();

  // 1. Check warm memory cache
  if (
    !forceRefresh &&
    memoryHistory.length > 0 &&
    now - lastHistoryFetchTime < HISTORY_TTL
  ) {
    return memoryHistory;
  }

  // 2. Check persistent Supabase history
  const supabaseHistory = await readHistoryFromSupabase(10);
  if (
    supabaseHistory &&
    supabaseHistory.points.length >= 5 &&
    !forceRefresh &&
    now - supabaseHistory.latestUpdatedAtMs < HISTORY_TTL
  ) {
    memoryHistory = supabaseHistory.points;
    lastHistoryFetchTime = supabaseHistory.latestUpdatedAtMs;
    return supabaseHistory.points;
  }

  // 3. Fetch official historical BCV series from DolarApi
  try {
    const data = await fetchJsonWithTimeout(
      "https://ve.dolarapi.com/v1/historicos/dolares/oficial"
    );

    if (Array.isArray(data)) {
      const mapped: HistoryPoint[] = data
        .map((item: any) => {
          const rawDate = typeof item.fecha === "string" ? item.fecha.slice(0, 10) : "";
          const fecha =
            rawDate.length === 10
              ? `${rawDate.slice(8, 10)}/${rawDate.slice(5, 7)}`
              : "";
          const bcv = Number(item.promedio || item.venta || 0);
          return { date_key: rawDate, fecha, bcv };
        })
        .filter((item) => item.date_key.length === 10 && item.bcv > 0)
        .sort((a, b) => a.date_key.localeCompare(b.date_key))
        .slice(-10);

      if (mapped.length > 0) {
        memoryHistory = mapped;
        lastHistoryFetchTime = now;
        await saveHistoryToSupabase(mapped);
        return mapped;
      }
    }
  } catch (error: any) {
    console.error("Error updating history cache:", error?.message ?? error);
  }

  // 4. Fallbacks: Supabase saved history -> memory -> synthetic fallback from latest BCV
  if (supabaseHistory && supabaseHistory.points.length > 0) {
    memoryHistory = supabaseHistory.points;
    return supabaseHistory.points;
  }

  if (memoryHistory.length > 0) {
    return memoryHistory;
  }

  const currentRates = await getRates();
  const fallback = buildFallbackHistory(currentRates.bcv.price);
  memoryHistory = fallback;
  return fallback;
}
