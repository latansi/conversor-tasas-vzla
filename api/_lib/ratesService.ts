import https from "https";
import {
  type BcvNextDayRate,
  type CachedRates,
  type HistoryPoint,
  readHistoryFromSupabase,
  readRatesFromSupabase,
  saveHistoryToSupabase,
  saveRatesToSupabase,
} from "./supabase.js";

export type { BcvNextDayRate, CachedRates, HistoryPoint };

const SPANISH_DAYS = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

const SPANISH_MONTHS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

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

function formatDateKeyToSpanishLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const utcDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dayName = SPANISH_DAYS[utcDate.getUTCDay()];
  const monthName = SPANISH_MONTHS[utcDate.getUTCMonth()];
  const dayPadded = String(d).padStart(2, "0");
  return `${dayName}, ${dayPadded} ${monthName} ${y}`;
}

function getNextBusinessDayFromDateKey(dateKey: string): {
  dateKey: string;
  label: string;
} {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = utcDate.getUTCDay(); // 0=Sun, 5=Fri, 6=Sat

  let addDays = 1;
  if (dow === 5) addDays = 3; // Fri -> Mon
  else if (dow === 6) addDays = 2; // Sat -> Mon
  else if (dow === 0) addDays = 1; // Sun -> Mon

  utcDate.setUTCDate(utcDate.getUTCDate() + addDays);
  const ny = utcDate.getUTCFullYear();
  const nm = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(utcDate.getUTCDate()).padStart(2, "0");
  const nextKey = `${ny}-${nm}-${nd}`;
  return {
    dateKey: nextKey,
    label: formatDateKeyToSpanishLabel(nextKey),
  };
}

function parseVenezuelanNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(/\./g, "").replace(/,/g, ".");
  const value = parseFloat(cleaned);
  return !isNaN(value) && value > 0 ? value : null;
}

function computeChangePercent(current: number, previous: number | null | undefined): number | null {
  if (!previous || previous <= 0 || !current || current <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

function createDefaultRates(): CachedRates {
  const nowIso = new Date().toISOString();
  const { dateKey } = getVenezuelaDateParts();
  const nextBiz = getNextBusinessDayFromDateKey(dateKey);
  return {
    bcv: {
      price: 45.8,
      last_update: nowIso,
      fecha_valor: dateKey,
      fecha_valor_label: formatDateKeyToSpanishLabel(dateKey),
      change_percent: null,
    },
    bcv_eur: {
      price: 49.5,
      last_update: nowIso,
      fecha_valor: dateKey,
      fecha_valor_label: formatDateKeyToSpanishLabel(dateKey),
      change_percent: null,
    },
    bcv_next_day: {
      usd: 45.8,
      eur: 49.5,
      fecha_valor: nextBiz.dateKey,
      fecha_valor_label: nextBiz.label,
      is_published: false,
      last_update: nowIso,
    },
    binance: {
      buy: 46.2,
      sell: 46.8,
      avg: 46.5,
      change_percent: null,
      last_update: nowIso,
    },
  };
}

let memoryCache: CachedRates = createDefaultRates();
let hasRealMemoryCache = false;
let memoryHistory: HistoryPoint[] = [];
let lastRatesFetchTime = 0;
let lastHistoryFetchTime = 0;

const RATES_TTL = 2 * 60 * 1000; // 2 minutes
const HISTORY_TTL = 60 * 60 * 1000; // 1 hour

interface BcvOfficialScrape {
  usd: number | null;
  eur: number | null;
  fechaValorDateKey: string | null;
  fechaValorLabel: string | null;
}

function scrapeBcvOfficial(): Promise<BcvOfficialScrape | null> {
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
      timeout: 6500,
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
        const usdMatch = data.match(/id=["']dolar["'][^]*?<strong>([^]*?)<\/strong>/i) ||
          data.match(/id=["']dolar["'][^]*?<strong[^>]*>([^]*?)<\/strong>/i);
        const eurMatch = data.match(/id=["']euro["'][^]*?<strong>([^]*?)<\/strong>/i) ||
          data.match(/id=["']euro["'][^]*?<strong[^>]*>([^]*?)<\/strong>/i);

        const usd = usdMatch?.[1] ? parseVenezuelanNumber(usdMatch[1]) : null;
        const eur = eurMatch?.[1] ? parseVenezuelanNumber(eurMatch[1]) : null;

        // Extract Fecha Valor ISO content and human label
        const fechaBlock = data.match(
          /Fecha\s*Valor\s*:[^]*?<span[^>]*content=["'](\d{4}-\d{2}-\d{2})[^"']*["'][^>]*>([^<]+)<\/span>/i
        );
        let fechaValorDateKey = fechaBlock?.[1] ?? null;
        let fechaValorLabel = fechaBlock?.[2]
          ? fechaBlock[2].replace(/\s+/g, " ").trim()
          : null;

        if (!fechaValorDateKey) {
          const altDate = data.match(/content=["'](\d{4}-\d{2}-\d{2})T00:00:00[^"']*["']/i);
          if (altDate?.[1]) {
            fechaValorDateKey = altDate[1];
            fechaValorLabel = formatDateKeyToSpanishLabel(altDate[1]);
          }
        }

        if (usd === null && eur === null) {
          resolve(null);
          return;
        }

        resolve({
          usd,
          eur,
          fechaValorDateKey,
          fechaValorLabel:
            fechaValorLabel ||
            (fechaValorDateKey ? formatDateKeyToSpanishLabel(fechaValorDateKey) : null),
        });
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

async function fetchDolarApiSingle(currency: "dolares" | "euros"): Promise<{
  price: number;
  last_update: string;
  fecha_valor: string | null;
}> {
  const data = await fetchJsonWithTimeout(`https://ve.dolarapi.com/v1/${currency}/oficial`);
  const price = Number(data?.promedio || data?.venta || data?.compra);
  if (!price || isNaN(price)) {
    throw new Error(`Invalid BCV ${currency} rate from DolarApi`);
  }
  const rawFecha =
    typeof data?.fechaActualizacion === "string" ? data.fechaActualizacion : "";
  const fechaMatch = rawFecha.match(/^(\d{4}-\d{2}-\d{2})/);
  return {
    price,
    last_update: rawFecha || new Date().toISOString(),
    fecha_valor: fechaMatch?.[1] ?? null,
  };
}

interface DailyOfficialEntry {
  date_key: string;
  fecha: string;
  price: number;
}

async function fetchDolarApiHistory(
  currency: "dolares" | "euros",
  source: "oficial" | "paralelo" = "oficial"
): Promise<DailyOfficialEntry[]> {
  const data = await fetchJsonWithTimeout(
    `https://ve.dolarapi.com/v1/historicos/${currency}/${source}`
  );
  if (!Array.isArray(data)) return [];

  return data
    .map((item: any) => {
      const rawDate = typeof item.fecha === "string" ? item.fecha.slice(0, 10) : "";
      const fecha =
        rawDate.length === 10
          ? `${rawDate.slice(8, 10)}/${rawDate.slice(5, 7)}`
          : "";
      const price = Number(item.promedio || item.venta || 0);
      return { date_key: rawDate, fecha, price };
    })
    .filter((item) => item.date_key.length === 10 && item.price > 0)
    .sort((a, b) => a.date_key.localeCompare(b.date_key));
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

function findEntryOnOrBefore(
  entries: DailyOfficialEntry[],
  dateKey: string
): DailyOfficialEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].date_key <= dateKey) return entries[i];
  }
  return null;
}

function findEntryStrictlyBefore(
  entries: DailyOfficialEntry[],
  dateKey: string
): DailyOfficialEntry | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].date_key < dateKey) return entries[i];
  }
  return null;
}

function mergeOfficialHistories(
  usdList: DailyOfficialEntry[],
  eurList: DailyOfficialEntry[],
  existingHistory: HistoryPoint[]
): HistoryPoint[] {
  const byDate = new Map<string, HistoryPoint>();

  for (const h of existingHistory) {
    if (h.date_key) {
      byDate.set(h.date_key, { ...h });
    }
  }

  for (const u of usdList) {
    const prev = byDate.get(u.date_key);
    byDate.set(u.date_key, {
      date_key: u.date_key,
      fecha: u.fecha,
      bcv: u.price,
      bcv_eur: prev?.bcv_eur ?? null,
      binance_avg: prev?.binance_avg ?? null,
    });
  }

  for (const e of eurList) {
    const prev = byDate.get(e.date_key);
    if (prev) {
      prev.bcv_eur = e.price;
    }
  }

  return Array.from(byDate.values())
    .filter((p) => p.date_key && p.bcv > 0)
    .sort((a, b) => (a.date_key ?? "").localeCompare(b.date_key ?? ""))
    .slice(-14);
}

export async function getRates(forceRefresh = false): Promise<CachedRates> {
  const now = Date.now();
  const { dateKey: todayDateKey, fecha: todayFecha } = getVenezuelaDateParts();

  // 1. Check warm serverless instance memory cache
  if (
    !forceRefresh &&
    hasRealMemoryCache &&
    lastRatesFetchTime > 0 &&
    now - lastRatesFetchTime < RATES_TTL
  ) {
    return memoryCache;
  }

  // 2. Check persistent Supabase cache (shared across all serverless instances)
  let baseline: CachedRates = memoryCache;
  const supabaseCached = await readRatesFromSupabase();
  if (supabaseCached) {
    if (supabaseCached.hasExtendedFields) {
      baseline = supabaseCached.rates;
      memoryCache = supabaseCached.rates;
      hasRealMemoryCache = true;
      if (!forceRefresh && now - supabaseCached.updatedAtMs < RATES_TTL) {
        lastRatesFetchTime = supabaseCached.updatedAtMs;
        return supabaseCached.rates;
      }
    } else {
      // Legacy Supabase row: use USD and Binance as baseline while still fetching EUR & next-day live
      baseline = {
        ...baseline,
        bcv: { ...baseline.bcv, ...supabaseCached.rates.bcv },
        binance: { ...baseline.binance, ...supabaseCached.rates.binance },
      };
    }
  }

  // 3. Fetch live sources in parallel independently
  const [
    bcvOfficialRes,
    dolarApiUsdRes,
    dolarApiEurRes,
    usdHistoryRes,
    eurHistoryRes,
    paraleloHistoryRes,
    buyResult,
    sellResult,
    supabaseHistoryRes,
  ] = await Promise.allSettled([
    scrapeBcvOfficial(),
    fetchDolarApiSingle("dolares"),
    fetchDolarApiSingle("euros"),
    fetchDolarApiHistory("dolares", "oficial"),
    fetchDolarApiHistory("euros", "oficial"),
    fetchDolarApiHistory("dolares", "paralelo"),
    fetchBinancePrices("BUY"),
    fetchBinancePrices("SELL"),
    readHistoryFromSupabase(10),
  ]);

  const nowIso = new Date().toISOString();
  const official =
    bcvOfficialRes.status === "fulfilled" ? bcvOfficialRes.value : null;
  const apiUsd =
    dolarApiUsdRes.status === "fulfilled" ? dolarApiUsdRes.value : null;
  const apiEur =
    dolarApiEurRes.status === "fulfilled" ? dolarApiEurRes.value : null;
  const usdHistory =
    usdHistoryRes.status === "fulfilled" ? usdHistoryRes.value : [];
  const eurHistory =
    eurHistoryRes.status === "fulfilled" ? eurHistoryRes.value : [];
  const paraleloHistory =
    paraleloHistoryRes.status === "fulfilled" ? paraleloHistoryRes.value : [];
  const savedHistory =
    supabaseHistoryRes.status === "fulfilled" && supabaseHistoryRes.value
      ? supabaseHistoryRes.value.points
      : memoryHistory;

  // Determine the official published BCV values (prefer direct bcv.org.ve, fallback to DolarApi)
  const officialUsd = official?.usd ?? apiUsd?.price ?? baseline.bcv.price;
  const officialEur = official?.eur ?? apiEur?.price ?? baseline.bcv_eur.price;
  const officialFechaKey =
    official?.fechaValorDateKey ??
    apiUsd?.fecha_valor ??
    apiEur?.fecha_valor ??
    todayDateKey;
  const officialFechaLabel =
    official?.fechaValorLabel ?? formatDateKeyToSpanishLabel(officialFechaKey);
  const officialLastUpdate =
    official !== null
      ? nowIso
      : apiUsd?.last_update ?? apiEur?.last_update ?? baseline.bcv.last_update;

  // Check if BCV homepage has already published the NEXT business day's rate (e.g. Lunes on Fri afternoon / Sat / Sun)
  const isNextDayPublished = officialFechaKey > todayDateKey;
  const nextBizFallback = getNextBusinessDayFromDateKey(todayDateKey);

  // Determine today's vigente rate vs next business day rate
  let activeUsdPrice = officialUsd;
  let activeEurPrice = officialEur;
  let activeFechaKey = officialFechaKey;
  let activeFechaLabel = officialFechaLabel;

  if (isNextDayPublished) {
    // BCV homepage already shows the next business day (e.g., Monday).
    // Keep today's vigente rate from latest historical business day <= today if available!
    const vigenteUsdEntry = findEntryOnOrBefore(usdHistory, todayDateKey);
    const vigenteEurEntry = findEntryOnOrBefore(eurHistory, todayDateKey);
    if (vigenteUsdEntry) {
      activeUsdPrice = vigenteUsdEntry.price;
      activeFechaKey = vigenteUsdEntry.date_key;
      activeFechaLabel = formatDateKeyToSpanishLabel(vigenteUsdEntry.date_key);
    } else if (
      baseline.bcv.fecha_valor &&
      baseline.bcv.fecha_valor <= todayDateKey &&
      baseline.bcv.price > 0
    ) {
      activeUsdPrice = baseline.bcv.price;
      activeFechaKey = baseline.bcv.fecha_valor;
      activeFechaLabel =
        baseline.bcv.fecha_valor_label ??
        formatDateKeyToSpanishLabel(baseline.bcv.fecha_valor);
    }

    if (vigenteEurEntry) {
      activeEurPrice = vigenteEurEntry.price;
    } else if (
      baseline.bcv_eur.fecha_valor &&
      baseline.bcv_eur.fecha_valor <= todayDateKey &&
      baseline.bcv_eur.price > 0
    ) {
      activeEurPrice = baseline.bcv_eur.price;
    }
  }

  // Daily % variation vs previous business day
  const prevUsdEntry = findEntryStrictlyBefore(usdHistory, activeFechaKey);
  const prevEurEntry = findEntryStrictlyBefore(eurHistory, activeFechaKey);
  const usdChangePercent =
    computeChangePercent(activeUsdPrice, prevUsdEntry?.price) ??
    baseline.bcv.change_percent ??
    null;
  const eurChangePercent =
    computeChangePercent(activeEurPrice, prevEurEntry?.price) ??
    baseline.bcv_eur.change_percent ??
    null;

  const bcvNextDay: BcvNextDayRate = isNextDayPublished
    ? {
        usd: officialUsd,
        eur: officialEur,
        fecha_valor: officialFechaKey,
        fecha_valor_label: officialFechaLabel,
        is_published: true,
        last_update: officialLastUpdate,
      }
    : {
        usd: officialUsd,
        eur: officialEur,
        fecha_valor: nextBizFallback.dateKey,
        fecha_valor_label: nextBizFallback.label,
        is_published: false,
        last_update: officialLastUpdate,
      };

  // Binance P2P calculations
  const buyPrices =
    buyResult.status === "fulfilled"
      ? [...buyResult.value].sort((a, b) => b - a)
      : [];
  const sellPrices =
    sellResult.status === "fulfilled"
      ? [...sellResult.value].sort((a, b) => a - b)
      : [];

  const avgBuy =
    buyPrices.length > 0
      ? getTopAverage(buyPrices, baseline.binance.buy)
      : baseline.binance.buy;
  const avgSell =
    sellPrices.length > 0
      ? getTopAverage(sellPrices, baseline.binance.sell)
      : baseline.binance.sell;
  const binanceAvg = (avgBuy + avgSell) / 2;
  const binanceUpdated =
    buyPrices.length > 0 || sellPrices.length > 0
      ? nowIso
      : baseline.binance.last_update;

  // Compute Binance % change vs previous day's saved binance_avg (or paralelo history fallback)
  const prevBinancePoint = [...savedHistory]
    .reverse()
    .find(
      (p) =>
        p.date_key &&
        p.date_key < todayDateKey &&
        p.binance_avg != null &&
        p.binance_avg > 0
    );
  const prevParaleloEntry = findEntryStrictlyBefore(paraleloHistory, todayDateKey);
  const binanceChangePercent =
    computeChangePercent(
      binanceAvg,
      prevBinancePoint?.binance_avg ?? prevParaleloEntry?.price
    ) ??
    baseline.binance.change_percent ??
    null;

  const freshRates: CachedRates = {
    bcv: {
      price: activeUsdPrice,
      last_update: officialLastUpdate,
      fecha_valor: activeFechaKey,
      fecha_valor_label: activeFechaLabel,
      change_percent: usdChangePercent,
    },
    bcv_eur: {
      price: activeEurPrice,
      last_update: officialLastUpdate,
      fecha_valor: activeFechaKey,
      fecha_valor_label: activeFechaLabel,
      change_percent: eurChangePercent,
    },
    bcv_next_day: bcvNextDay,
    binance: {
      buy: avgBuy,
      sell: avgSell,
      avg: binanceAvg,
      change_percent: binanceChangePercent,
      last_update: binanceUpdated,
    },
  };

  const anyLiveSuccess =
    official !== null ||
    apiUsd !== null ||
    apiEur !== null ||
    buyResult.status === "fulfilled" ||
    sellResult.status === "fulfilled";

  memoryCache = freshRates;
  if (anyLiveSuccess) {
    hasRealMemoryCache = true;
    lastRatesFetchTime = now;

    // Also keep history warm if we got USD/EUR history
    if (usdHistory.length > 0) {
      const merged = mergeOfficialHistories(usdHistory, eurHistory, savedHistory);
      if (merged.length > 0) {
        memoryHistory = merged;
        lastHistoryFetchTime = now;
      }
    }

    // Persist latest rates & today's snapshot in Supabase
    await Promise.allSettled([
      saveRatesToSupabase(freshRates),
      saveHistoryToSupabase([
        {
          date_key: todayDateKey,
          fecha: todayFecha,
          bcv: freshRates.bcv.price,
          bcv_eur: freshRates.bcv_eur.price,
          binance_avg: freshRates.binance.avg,
        },
      ]),
    ]);
  }

  return freshRates;
}

function buildFallbackHistory(bcvRate: number, eurRate: number): HistoryPoint[] {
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
      bcv_eur: Number((eurRate + offset * 1.1).toFixed(2)),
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
  const supabaseHistory = await readHistoryFromSupabase(12);
  if (
    supabaseHistory &&
    supabaseHistory.points.length >= 5 &&
    supabaseHistory.hasEurData &&
    !forceRefresh &&
    now - supabaseHistory.latestUpdatedAtMs < HISTORY_TTL
  ) {
    memoryHistory = supabaseHistory.points;
    lastHistoryFetchTime = supabaseHistory.latestUpdatedAtMs;
    return supabaseHistory.points;
  }

  // 3. Fetch official historical BCV USD + EUR series from DolarApi
  try {
    const [usdRes, eurRes] = await Promise.allSettled([
      fetchDolarApiHistory("dolares"),
      fetchDolarApiHistory("euros"),
    ]);

    const usdList = usdRes.status === "fulfilled" ? usdRes.value : [];
    const eurList = eurRes.status === "fulfilled" ? eurRes.value : [];

    if (usdList.length > 0) {
      const merged = mergeOfficialHistories(
        usdList,
        eurList,
        supabaseHistory?.points ?? memoryHistory
      ).slice(-10);

      if (merged.length > 0) {
        memoryHistory = merged;
        lastHistoryFetchTime = now;
        await saveHistoryToSupabase(merged);
        return merged;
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
  const fallback = buildFallbackHistory(
    currentRates.bcv.price,
    currentRates.bcv_eur.price
  );
  memoryHistory = fallback;
  return fallback;
}
