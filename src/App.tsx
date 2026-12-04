/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Loader2,
  RefreshCcw,
  TrendingUp,
  TrendingDown,
  Info,
  ShieldCheck,
  Coins,
  Euro,
  CalendarClock,
  Copy,
  Check,
  Sparkles,
  X,
  Share2,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

interface BcvRateEntry {
  price: number;
  last_update: string;
  fecha_valor?: string | null;
  fecha_valor_label?: string | null;
  change_percent?: number | null;
}

interface BcvNextDayRate {
  usd: number;
  eur: number;
  fecha_valor: string;
  fecha_valor_label: string;
  is_published: boolean;
  last_update: string;
}

interface RateData {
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

interface HistoryPoint {
  date_key?: string;
  fecha: string;
  bcv: number;
  bcv_eur?: number | null;
  binance_avg?: number | null;
}

type SelectedRateType = 'bcv' | 'eur' | 'usdt';
type ChartCurrency = 'usd' | 'eur' | 'both';

function isWeekendInVenezuela(): boolean {
  try {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Caracas',
      weekday: 'short',
    }).format(new Date());
    return weekday === 'Sat' || weekday === 'Sun';
  } catch {
    const d = new Date().getDay();
    return d === 0 || d === 6;
  }
}

function formatDateKeyDDMMYYYY(dateKey?: string | null): string {
  if (!dateKey) return '--/--/----';
  const parts = dateKey.slice(0, 10).split('-');
  if (parts.length !== 3) return dateKey;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatUsdtTimestamp(isoString?: string): string {
  if (!isoString) return '--/--/----';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return '--/--/----';
  const datePart = date.toLocaleDateString('es-VE', {
    timeZone: 'America/Caracas',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timePart = date
    .toLocaleTimeString('en-US', {
      timeZone: 'America/Caracas',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    .toUpperCase();
  return `${datePart}, ${timePart}`;
}

function formatShortTimestamp(isoString?: string): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (isNaN(date.getTime())) return '';
  return (
    date.toLocaleTimeString('es-VE', {
      timeZone: 'America/Caracas',
      hour: '2-digit',
      minute: '2-digit',
    }) +
    ' · ' +
    date.toLocaleDateString('es-VE', {
      timeZone: 'America/Caracas',
      day: '2-digit',
      month: '2-digit',
    })
  );
}

function formatRate(value?: number | null): string {
  if (value == null || isNaN(value) || value <= 0) return '0.00';
  return value.toFixed(2);
}

function roundRateTo2(value?: number | null): number {
  if (value == null || isNaN(value) || value <= 0) return 0;
  return Number(value.toFixed(2));
}

function extractDayName(label?: string | null): string {
  if (!label) return 'Próximo día hábil';
  const commaIdx = label.indexOf(',');
  return commaIdx > 0 ? label.slice(0, commaIdx).trim() : label;
}

export default function App() {
  const [rates, setRates] = useState<RateData | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [useNextDayInCalc, setUseNextDayInCalc] = useState(false);
  const [initializedNextDayDefault, setInitializedNextDayDefault] = useState(false);
  const [chartCurrency, setChartCurrency] = useState<ChartCurrency>('usd');
  const [sharedFeedback, setSharedFeedback] = useState(false);

  const fetchData = useCallback(async (forceRefresh = false) => {
    setRefreshing(true);
    setError(null);
    const query = forceRefresh ? '?refresh=1' : '';
    try {
      const ratesRes = await fetch(`/api/rates${query}`);
      if (!ratesRes.ok) throw new Error('Error al obtener tasas');
      const ratesJson: RateData = await ratesRes.json();
      setRates(ratesJson);

      const historyRes = await fetch(`/api/history${query}`);
      if (historyRes.ok) {
        const historyJson: HistoryPoint[] = await historyRes.json();
        setHistory(historyJson);
      }
    } catch (err: any) {
      console.error('Failed to fetch data', err);
      setError('No se pudieron actualizar algunas tasas. Usando datos de respaldo.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData(false);
  }, [fetchData]);

  // On weekends, if BCV has already published Monday's rate, activate it by default in the calculator
  useEffect(() => {
    if (rates && !initializedNextDayDefault) {
      if (rates.bcv_next_day?.is_published && isWeekendInVenezuela()) {
        setUseNextDayInCalc(true);
      }
      setInitializedNextDayDefault(true);
    }
  }, [rates, initializedNextDayDefault]);

  if (loading && !rates) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-slate-950 text-yellow-500">
        <Loader2 className="h-10 w-10 animate-spin text-yellow-500 mb-4" />
        <p className="text-slate-400 text-sm font-medium animate-pulse">
          Cargando tasas en vivo...
        </p>
      </div>
    );
  }

  const fallbackRates: RateData = rates ?? {
    bcv: { price: 0, last_update: '' },
    bcv_eur: { price: 0, last_update: '' },
    bcv_next_day: {
      usd: 0,
      eur: 0,
      fecha_valor: '',
      fecha_valor_label: 'Próximo día hábil',
      is_published: false,
      last_update: '',
    },
    binance: { buy: 0, sell: 0, avg: 0, last_update: '' },
  };

  const bcvPrice = fallbackRates.bcv.price || 1;
  const bcvEurPrice = fallbackRates.bcv_eur?.price || 1;
  const binancePrice = fallbackRates.binance.avg || 1;
  const spreadUsdPercent = ((binancePrice - bcvPrice) / bcvPrice) * 100;
  const spreadEurPercent = ((binancePrice - bcvEurPrice) / bcvEurPrice) * 100;

  const nextDay = fallbackRates.bcv_next_day;
  const nextDayName = extractDayName(nextDay?.fecha_valor_label);
  const nextUsdDiff =
    nextDay?.is_published && bcvPrice > 0
      ? ((nextDay.usd - bcvPrice) / bcvPrice) * 100
      : null;
  const nextEurDiff =
    nextDay?.is_published && bcvEurPrice > 0
      ? ((nextDay.eur - bcvEurPrice) / bcvEurPrice) * 100
      : null;

  const hasEurHistory = history.some((h) => h.bcv_eur != null && h.bcv_eur > 0);

  const handleShareApp = async () => {
    const appUrl = window.location.origin;
    const shareLines = [
      'TasaVzla — Tasas en tiempo real',
      `• Dólar BCV: Bs. ${formatRate(fallbackRates.bcv.price)}`,
      `• Euro BCV: Bs. ${formatRate(fallbackRates.bcv_eur?.price)}`,
      `• USDT Binance: Bs. ${formatRate(fallbackRates.binance.avg)}`,
    ];
    if (nextDay?.is_published) {
      shareLines.push(
        `• BCV ${nextDayName}: USD Bs. ${formatRate(nextDay.usd)} | EUR Bs. ${formatRate(nextDay.eur)}`
      );
    }
    const shareText = shareLines.join('\n');

    try {
      if (navigator.share) {
        await navigator.share({
          title: 'TasaVzla — BCV (USD y EUR) y Binance P2P',
          text: shareText,
          url: appUrl,
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }

    try {
      await navigator.clipboard.writeText(`${shareText}\n${appUrl}`);
      setSharedFeedback(true);
      setTimeout(() => setSharedFeedback(false), 2000);
    } catch {
      // Ignore if clipboard access is unavailable
    }
  };

  return (
    <div className="relative min-h-screen bg-slate-950 text-slate-100 overflow-x-hidden pb-14">
      {/* Dynamic Background Glows */}
      <div className="absolute top-[-10%] left-[-10%] w-[500px] h-[500px] rounded-full bg-yellow-500/5 blur-[120px] pointer-events-none" />
      <div className="absolute top-[25%] right-[-10%] w-[520px] h-[520px] rounded-full bg-indigo-500/5 blur-[140px] pointer-events-none" />
      <div className="absolute bottom-[10%] left-[20%] w-[500px] h-[500px] rounded-full bg-blue-500/5 blur-[150px] pointer-events-none" />

      {/* Main Container */}
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        {/* Glassmorphic Header */}
        <header className="sticky top-0 z-50 my-4 flex items-center justify-between rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 backdrop-blur-md shadow-lg">
          <div className="flex items-center gap-3">
            <div className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
            </div>
            <div>
              <h1 className="bg-gradient-to-r from-yellow-400 via-amber-200 to-yellow-500 bg-clip-text text-xl font-extrabold tracking-tight text-transparent">
                TasaVzla
              </h1>
              <p className="text-[10px] text-slate-400 font-medium tracking-wider uppercase">
                BCV (USD · EUR) &amp; Binance P2P
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShareApp}
              title="Compartir TasaVzla"
              aria-label="Compartir TasaVzla"
              className={`flex items-center gap-2 rounded-xl border px-3 sm:px-3.5 py-2 text-xs font-semibold transition-all duration-200 active:scale-95 cursor-pointer ${
                sharedFeedback
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-800/80 hover:bg-slate-700/80 border-slate-700 text-blue-400'
              }`}
            >
              {sharedFeedback ? (
                <>
                  <Check className="h-4 w-4 text-emerald-400" />
                  <span className="hidden sm:inline">¡Copiado!</span>
                </>
              ) : (
                <>
                  <Share2 className="h-4 w-4" />
                  <span className="hidden sm:inline">Compartir</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => fetchData(true)}
              disabled={refreshing}
              title="Actualizar tasas"
              aria-label="Actualizar tasas"
              className="flex items-center gap-2 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 px-3 sm:px-3.5 py-2 text-xs font-semibold text-yellow-400 transition-all duration-200 active:scale-95 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCcw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
          </div>
        </header>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/10 p-3.5 text-xs text-amber-300">
            <Info className="h-4 w-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <main className="space-y-6">
          {/* Interactive Calculator (styled after user's reference image) */}
          <section id="calculadora">
            <ConverterCard
              rates={fallbackRates}
              useNextDay={useNextDayInCalc}
              onToggleNextDay={setUseNextDayInCalc}
            />
          </section>

          {/* Recuadro Tasa Próximo Día Hábil / Lunes (BCV Oficial) */}
          <section
            className={`relative overflow-hidden rounded-3xl border p-5 sm:p-6 backdrop-blur-sm shadow-xl transition-all duration-300 ${
              nextDay?.is_published
                ? 'border-emerald-500/40 bg-gradient-to-br from-emerald-950/35 via-slate-900/70 to-blue-950/30'
                : 'border-blue-500/30 bg-gradient-to-br from-slate-900/75 via-slate-900/50 to-blue-950/25'
            }`}
          >
            <div className="absolute -top-10 -right-10 h-36 w-36 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div className="flex items-start sm:items-center gap-3">
                <div
                  className={`rounded-2xl p-2.5 border shrink-0 ${
                    nextDay?.is_published
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                      : 'bg-blue-500/15 border-blue-500/30 text-blue-400'
                  }`}
                >
                  <CalendarClock className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base sm:text-lg font-bold text-slate-100">
                      Tasa Próximo Día Hábil ({nextDayName})
                    </h2>
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                        nextDay?.is_published
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      {nextDay?.is_published
                        ? 'Publicada en BCV.org.ve'
                        : 'Pendiente BCV (~4:30 PM)'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {nextDay?.is_published ? (
                      <>
                        Fecha Valor oficial BCV:{' '}
                        <span className="text-slate-200 font-semibold">
                          {nextDay.fecha_valor_label}
                        </span>
                        {' · '}Ideal para operaciones de fin de semana y próximo día laboral.
                      </>
                    ) : (
                      <>
                        Próxima Fecha Valor:{' '}
                        <span className="text-slate-200 font-semibold">
                          {nextDay?.fecha_valor_label}
                        </span>
                        . El BCV aún muestra la tasa vigente ({fallbackRates.bcv.fecha_valor_label || formatDateKeyDDMMYYYY(fallbackRates.bcv.fecha_valor)}); se actualizará automáticamente al publicarse.
                      </>
                    )}
                  </p>
                </div>
              </div>

              {nextDay?.is_published && (
                <button
                  type="button"
                  onClick={() => setUseNextDayInCalc((prev) => !prev)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shrink-0 ${
                    useNextDayInCalc
                      ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/20'
                      : 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-500/30'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {useNextDayInCalc
                    ? `Activa en calculadora (${nextDayName})`
                    : `Usar tasa del ${nextDayName}`}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Next-Day USD */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-4 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-400 block">
                    Dólar BCV · {nextDay?.is_published ? nextDayName : 'Referencia actual'}
                  </span>
                  <p className="text-2xl sm:text-3xl font-black text-slate-100 mt-1 tabular-nums">
                    Bs. {formatRate(nextDay?.usd)}
                  </p>
                </div>
                <div className="text-right">
                  {nextUsdDiff !== null ? (
                    <ChangeBadge value={nextUsdDiff} suffix="%" />
                  ) : (
                    <span className="text-[11px] text-slate-500 font-mono">
                      {formatDateKeyDDMMYYYY(
                        nextDay?.is_published
                          ? nextDay.fecha_valor
                          : fallbackRates.bcv.fecha_valor
                      )}
                    </span>
                  )}
                </div>
              </div>

              {/* Next-Day EUR */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-4 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400 block">
                    Euro BCV · {nextDay?.is_published ? nextDayName : 'Referencia actual'}
                  </span>
                  <p className="text-2xl sm:text-3xl font-black text-slate-100 mt-1 tabular-nums">
                    Bs. {formatRate(nextDay?.eur)}
                  </p>
                </div>
                <div className="text-right">
                  {nextEurDiff !== null ? (
                    <ChangeBadge value={nextEurDiff} suffix="%" />
                  ) : (
                    <span className="text-[11px] text-slate-500 font-mono">
                      {formatDateKeyDDMMYYYY(
                        nextDay?.is_published
                          ? nextDay.fecha_valor
                          : fallbackRates.bcv_eur?.fecha_valor
                      )}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* Rate Cards Grid (USD BCV, EUR BCV, Binance USDT) */}
          <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Card Tasa Oficial BCV USD */}
            <div className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/40 p-5 backdrop-blur-sm shadow-xl transition-all duration-300 hover:border-blue-500/30">
              <div className="absolute top-0 right-0 h-24 w-24 bg-blue-500/10 rounded-full blur-2xl" />
              <div className="flex items-center justify-between mb-3">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-blue-400 bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/20">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Dólar BCV
                </span>
                <ChangeBadge value={fallbackRates.bcv.change_percent} suffix="%" />
              </div>
              <p className="text-xs text-slate-400 font-medium">1 USD equivale a</p>
              <p className="text-3xl font-black text-slate-100 my-2 tracking-tight tabular-nums">
                Bs. {formatRate(fallbackRates.bcv.price)}
              </p>
              <div className="pt-3 border-t border-slate-800/50 flex justify-between items-center text-[11px] text-slate-500">
                <span>Fecha Valor</span>
                <span className="font-mono text-slate-300">
                  {formatDateKeyDDMMYYYY(fallbackRates.bcv.fecha_valor)}
                </span>
              </div>
            </div>

            {/* Card Tasa Oficial BCV EUR */}
            <div className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/40 p-5 backdrop-blur-sm shadow-xl transition-all duration-300 hover:border-indigo-500/30">
              <div className="absolute top-0 right-0 h-24 w-24 bg-indigo-500/10 rounded-full blur-2xl" />
              <div className="flex items-center justify-between mb-3">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300 bg-indigo-500/10 px-3 py-1 rounded-full border border-indigo-500/20">
                  <Euro className="h-3.5 w-3.5" />
                  Euro BCV
                </span>
                <ChangeBadge value={fallbackRates.bcv_eur?.change_percent} suffix="%" />
              </div>
              <p className="text-xs text-slate-400 font-medium">1 EUR equivale a</p>
              <p className="text-3xl font-black text-slate-100 my-2 tracking-tight tabular-nums">
                Bs. {formatRate(fallbackRates.bcv_eur?.price)}
              </p>
              <div className="pt-3 border-t border-slate-800/50 flex justify-between items-center text-[11px] text-slate-500">
                <span>Fecha Valor</span>
                <span className="font-mono text-slate-300">
                  {formatDateKeyDDMMYYYY(fallbackRates.bcv_eur?.fecha_valor || fallbackRates.bcv.fecha_valor)}
                </span>
              </div>
            </div>

            {/* Card Binance P2P */}
            <div className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-slate-900/40 p-5 backdrop-blur-sm shadow-xl transition-all duration-300 hover:border-yellow-500/30">
              <div className="absolute top-0 right-0 h-24 w-24 bg-yellow-500/10 rounded-full blur-2xl" />
              <div className="flex items-center justify-between mb-3">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-yellow-400 bg-yellow-500/10 px-3 py-1 rounded-full border border-yellow-500/20">
                  <Coins className="h-3.5 w-3.5" />
                  Binance P2P
                </span>
                <ChangeBadge value={fallbackRates.binance.change_percent} suffix="%" />
              </div>
              <p className="text-xs text-slate-400 font-medium">Tasa Promedio USDT</p>
              <p className="text-3xl font-black text-yellow-400 my-2 tracking-tight tabular-nums">
                Bs. {formatRate(fallbackRates.binance.avg)}
              </p>
              <div className="grid grid-cols-2 gap-2 mt-2 mb-3 bg-slate-950/40 rounded-xl p-2 border border-slate-800/40 text-xs">
                <div>
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                    Comprar
                  </span>
                  <span className="text-slate-200 font-bold tabular-nums">
                    Bs. {formatRate(fallbackRates.binance.sell)}
                  </span>
                </div>
                <div className="border-l border-slate-800/80 pl-2.5">
                  <span className="text-slate-500 block text-[10px] uppercase font-semibold">
                    Vender
                  </span>
                  <span className="text-slate-200 font-bold tabular-nums">
                    Bs. {formatRate(fallbackRates.binance.buy)}
                  </span>
                </div>
              </div>
              <div className="pt-2 border-t border-slate-800/50 flex justify-between items-center text-[11px] text-slate-500">
                <span>Rastreo P2P</span>
                <span className="font-mono text-slate-300">
                  {formatShortTimestamp(fallbackRates.binance.last_update)}
                </span>
              </div>
            </div>
          </section>

          {/* Spread Indicator Banner */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl border border-slate-800/80 bg-slate-900/35 p-4 backdrop-blur-sm">
            <div className="flex items-center gap-3">
              <div className="rounded-xl bg-yellow-500/10 p-2 border border-yellow-500/20 shrink-0">
                <TrendingUp className="h-5 w-5 text-yellow-400" />
              </div>
              <div>
                <p className="text-xs text-slate-400 font-semibold">
                  Brecha Cambiaria (Binance USDT vs BCV)
                </p>
                <p className="text-sm text-slate-200 font-medium">
                  Diferencia actual frente al Dólar y Euro oficial del BCV.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 self-end sm:self-center">
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 font-extrabold text-xs sm:text-sm tabular-nums">
                USD: {spreadUsdPercent >= 0 ? '+' : ''}
                {spreadUsdPercent.toFixed(2)}%
              </span>
              <span className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 font-extrabold text-xs sm:text-sm tabular-nums">
                EUR: {spreadEurPercent >= 0 ? '+' : ''}
                {spreadEurPercent.toFixed(2)}%
              </span>
            </div>
          </div>

          {/* Historical Rate Graph */}
          {history.length > 0 && (
            <section className="rounded-3xl border border-slate-800/80 bg-slate-900/40 p-5 sm:p-6 backdrop-blur-sm shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-5 w-5 text-blue-400" />
                  <h2 className="text-base font-semibold text-slate-100">
                    Tendencia Tasas Oficiales BCV
                  </h2>
                </div>
                {hasEurHistory && (
                  <div className="inline-flex rounded-xl bg-slate-950/80 p-1 border border-slate-800 self-start sm:self-auto">
                    {(
                      [
                        { id: 'usd', label: 'Dólar' },
                        { id: 'eur', label: 'Euro' },
                        { id: 'both', label: 'Ambos' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setChartCurrency(tab.id)}
                        className={`px-3 py-1 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          chartCurrency === tab.id
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={history}
                    margin={{ top: 10, right: 8, left: -12, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="colorBcv" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="colorEur" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#818cf8" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#818cf8" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#1e293b"
                      opacity={0.5}
                    />
                    <XAxis
                      dataKey="fecha"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      domain={['auto', 'auto']}
                      tickLine={false}
                      tickFormatter={(v) => `Bs.${Math.round(Number(v))}`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        borderRadius: '12px',
                        color: '#f8fafc',
                        fontSize: '12px',
                      }}
                      formatter={(value: any, name: any) => [
                        `Bs. ${Number(value).toFixed(2)}`,
                        name === 'bcv_eur' ? 'Euro BCV' : 'Dólar BCV',
                      ]}
                    />
                    {(chartCurrency === 'usd' || chartCurrency === 'both') && (
                      <Area
                        type="monotone"
                        dataKey="bcv"
                        name="bcv"
                        stroke="#3b82f6"
                        strokeWidth={2}
                        fillOpacity={1}
                        fill="url(#colorBcv)"
                      />
                    )}
                    {hasEurHistory &&
                      (chartCurrency === 'eur' || chartCurrency === 'both') && (
                        <Area
                          type="monotone"
                          dataKey="bcv_eur"
                          name="bcv_eur"
                          stroke="#818cf8"
                          strokeWidth={2}
                          fillOpacity={1}
                          fill="url(#colorEur)"
                        />
                      )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

function ChangeBadge({
  value,
  suffix = '',
}: {
  value?: number | null;
  suffix?: string;
}) {
  if (value == null || isNaN(value)) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 tabular-nums">
        0.00{suffix}
      </span>
    );
  }
  const isPositive = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-bold tabular-nums ${
        isPositive ? 'text-emerald-400' : 'text-red-400'
      }`}
    >
      {isPositive ? (
        <TrendingUp className="h-3.5 w-3.5" />
      ) : (
        <TrendingDown className="h-3.5 w-3.5" />
      )}
      {value.toFixed(2)}
      {suffix}
    </span>
  );
}

function CompareDocsIcon({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {/* Left document */}
      <rect x="6" y="7" width="14" height="20" rx="2" />
      <line x1="9.5" y1="12" x2="16.5" y2="12" />
      <line x1="9.5" y1="16" x2="16.5" y2="16" />
      <line x1="9.5" y1="20" x2="14.5" y2="20" />
      {/* Right document */}
      <rect x="28" y="7" width="14" height="20" rx="2" />
      <line x1="31.5" y1="12" x2="38.5" y2="12" />
      <line x1="31.5" y1="16" x2="38.5" y2="16" />
      <line x1="31.5" y1="20" x2="36.5" y2="20" />
      {/* Magnifying glass in center */}
      <circle cx="24" cy="24" r="7.5" fill="#2e3138" />
      <line x1="24" y1="31.5" x2="24" y2="41" strokeWidth="2.8" />
    </svg>
  );
}

function ConverterCard({
  rates,
  useNextDay,
  onToggleNextDay,
}: {
  rates: RateData;
  useNextDay: boolean;
  onToggleNextDay: (val: boolean) => void;
}) {
  const [selectedRate, setSelectedRate] = useState<SelectedRateType>('bcv');
  const [foreignInput, setForeignInput] = useState<string>('');
  const [vesInput, setVesInput] = useState<string>('');
  const [lastEdited, setLastEdited] = useState<'foreign' | 'ves'>('foreign');
  const [copiedField, setCopiedField] = useState<'foreign' | 'ves' | 'summary' | null>(null);
  const [showCompare, setShowCompare] = useState(false);

  const nextDayActive = Boolean(useNextDay && rates.bcv_next_day?.is_published);
  const nextDayShort = extractDayName(rates.bcv_next_day?.fecha_valor_label);

  const vigenteUsdRate = roundRateTo2(rates.bcv.price);
  const vigenteEurRate = roundRateTo2(rates.bcv_eur?.price);
  const nextUsdRate = roundRateTo2(rates.bcv_next_day?.usd);
  const nextEurRate = roundRateTo2(rates.bcv_next_day?.eur);

  const bcvUsdPrice = nextDayActive ? nextUsdRate : vigenteUsdRate;
  const bcvEurPrice = nextDayActive ? nextEurRate : vigenteEurRate;
  const usdtPrice = roundRateTo2(rates.binance.avg);

  const activeRate = useMemo(() => {
    if (selectedRate === 'usdt') return usdtPrice;
    if (selectedRate === 'eur') return bcvEurPrice;
    return bcvUsdPrice;
  }, [selectedRate, usdtPrice, bcvEurPrice, bcvUsdPrice]);

  const parseInput = (val: string): number | null => {
    const normalized = val.replace(/\s+/g, '').replace(/,/g, '.');
    if (normalized === '' || normalized === '.') return null;
    const num = parseFloat(normalized);
    return isNaN(num) ? null : num;
  };

  // Recalculate opposite input whenever the selected rate or active day changes
  useEffect(() => {
    if (!activeRate || activeRate <= 0) return;
    if (lastEdited === 'foreign') {
      const num = parseInput(foreignInput);
      if (num === null) {
        setVesInput('');
      } else {
        setVesInput((num * activeRate).toFixed(2));
      }
    } else {
      const num = parseInput(vesInput);
      if (num === null) {
        setForeignInput('');
      } else {
        setForeignInput((num / activeRate).toFixed(2));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRate]);

  const handleForeignChange = (raw: string) => {
    const sanitized = raw.replace(/[^0-9.,]/g, '');
    setForeignInput(sanitized);
    setLastEdited('foreign');
    const num = parseInput(sanitized);
    if (num === null || !activeRate) {
      setVesInput('');
    } else {
      setVesInput((num * activeRate).toFixed(2));
    }
  };

  const handleVesChange = (raw: string) => {
    const sanitized = raw.replace(/[^0-9.,]/g, '');
    setVesInput(sanitized);
    setLastEdited('ves');
    const num = parseInput(sanitized);
    if (num === null || !activeRate) {
      setForeignInput('');
    } else {
      setForeignInput((num / activeRate).toFixed(2));
    }
  };

  const handleCopy = async (text: string, field: 'foreign' | 'ves' | 'summary') => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1600);
    } catch {
      // Fallback ignored silently if clipboard blocked
    }
  };

  const foreignLabel =
    selectedRate === 'eur'
      ? 'Euros'
      : selectedRate === 'usdt'
      ? 'USDT'
      : 'Dólares';
  const foreignSymbol = selectedRate === 'eur' ? '€' : '$';

  const bcvDisplayDate = formatDateKeyDDMMYYYY(
    nextDayActive ? rates.bcv_next_day.fecha_valor : rates.bcv.fecha_valor
  );
  const usdtDisplayDate = formatUsdtTimestamp(rates.binance.last_update);

  // Comparison calculations (defaults to 1 unit if empty so the compare panel is always informative)
  const compareBaseForeign = parseInput(foreignInput) ?? 1;
  const compareBaseVes = parseInput(vesInput);

  const summaryText = [
    `TasaVzla (${bcvDisplayDate})`,
    `Monto: ${foreignSymbol}${compareBaseForeign.toFixed(2)} ${foreignLabel}`,
    `• BCV USD (${formatRate(vigenteUsdRate)}): Bs. ${(compareBaseForeign * vigenteUsdRate).toFixed(2)}`,
    `• BCV Euro (${formatRate(vigenteEurRate)}): Bs. ${(compareBaseForeign * vigenteEurRate).toFixed(2)}`,
    `• USDT Binance (${formatRate(usdtPrice)}): Bs. ${(compareBaseForeign * usdtPrice).toFixed(2)}`,
    ...(rates.bcv_next_day?.is_published
      ? [
          `• BCV ${nextDayShort} USD (${formatRate(nextUsdRate)}): Bs. ${(compareBaseForeign * nextUsdRate).toFixed(2)}`,
          `• BCV ${nextDayShort} EUR (${formatRate(nextEurRate)}): Bs. ${(compareBaseForeign * nextEurRate).toFixed(2)}`,
        ]
      : []),
  ].join('\n');

  const toggleBcvEur = () => {
    setSelectedRate((prev) => (prev === 'eur' ? 'bcv' : 'eur'));
  };

  // Next-day delta display when toggled on
  const bcvUsdChange = nextDayActive
    ? rates.bcv.price > 0
      ? ((rates.bcv_next_day.usd - rates.bcv.price) / rates.bcv.price) * 100
      : null
    : rates.bcv.change_percent;
  const bcvEurChange = nextDayActive
    ? rates.bcv_eur?.price > 0
      ? ((rates.bcv_next_day.eur - rates.bcv_eur.price) / rates.bcv_eur.price) * 100
      : null
    : rates.bcv_eur?.change_percent;

  return (
    <div className="mx-auto max-w-xl">
      {/* Main Dark Calculator Card (matches shared reference image) */}
      <div className="rounded-[28px] border-2 border-slate-400/55 bg-[#2e3138] p-4 sm:p-6 shadow-2xl">
        {/* Optional switcher when next business day rate is already published on BCV */}
        {rates.bcv_next_day?.is_published && (
          <div className="flex justify-center mb-3">
            <div className="inline-flex items-center rounded-full bg-slate-900/75 p-1 border border-slate-700/80 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => onToggleNextDay(false)}
                className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                  !nextDayActive
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                BCV Vigente
              </button>
              <button
                type="button"
                onClick={() => onToggleNextDay(true)}
                className={`px-3 py-1 rounded-full transition-all cursor-pointer ${
                  nextDayActive
                    ? 'bg-emerald-500 text-slate-950 font-bold shadow'
                    : 'text-emerald-300 hover:text-emerald-200'
                }`}
              >
                BCV {nextDayShort} ({formatDateKeyDDMMYYYY(rates.bcv_next_day.fecha_valor).slice(0, 5)})
              </button>
            </div>
          </div>
        )}

        {/* Top Row: Tasa USDT Centered */}
        <div className="flex flex-col items-center">
          <span className="text-sm font-semibold text-slate-200 mb-1.5">
            Tasa USDT
          </span>
          <RatePillButton
            value={usdtPrice}
            active={selectedRate === 'usdt'}
            onClick={() => setSelectedRate('usdt')}
            className="w-[210px] sm:w-[230px]"
          />
          <div className="mt-1.5 min-h-[20px]">
            <ChangeBadge value={rates.binance.change_percent} />
          </div>
        </div>

        {/* Middle Row: Tasa BCV (left) — Toggle Slider (center) — Tasa Euro (right) */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4 mt-1 mb-5">
          {/* Tasa BCV */}
          <div className="flex flex-col items-center">
            <span className="text-sm font-semibold text-slate-200 mb-1.5 text-center">
              {nextDayActive ? `BCV ${nextDayShort}` : 'Tasa BCV'}
            </span>
            <RatePillButton
              value={bcvUsdPrice}
              active={selectedRate === 'bcv'}
              onClick={() => setSelectedRate('bcv')}
              className="w-full"
            />
            <div className="mt-1.5 min-h-[20px]">
              <ChangeBadge value={bcvUsdChange} />
            </div>
          </div>

          {/* Center Slider Indicator between BCV and Euro */}
          <button
            type="button"
            onClick={toggleBcvEur}
            title="Alternar entre Tasa BCV y Tasa Euro"
            aria-label="Alternar entre Tasa BCV y Tasa Euro"
            className="relative flex items-center w-9 sm:w-11 h-6 mt-1 cursor-pointer group focus:outline-none"
          >
            <span className="w-full h-1 rounded-full bg-slate-500/80 block" />
            <span
              className={`absolute h-4 w-4 rounded-full transition-all duration-200 shadow-md ${
                selectedRate === 'usdt'
                  ? 'left-1/2 -translate-x-1/2 bg-slate-400'
                  : selectedRate === 'eur'
                  ? 'right-0 bg-[#0057e7] ring-2 ring-blue-400/50'
                  : 'left-0 bg-[#0057e7] ring-2 ring-blue-400/50'
              }`}
            />
          </button>

          {/* Tasa Euro */}
          <div className="flex flex-col items-center">
            <span className="text-sm font-semibold text-slate-200 mb-1.5 text-center">
              {nextDayActive ? `Euro ${nextDayShort}` : 'Tasa Euro'}
            </span>
            <RatePillButton
              value={bcvEurPrice}
              active={selectedRate === 'eur'}
              onClick={() => setSelectedRate('eur')}
              className="w-full"
            />
            <div className="mt-1.5 min-h-[20px]">
              <ChangeBadge value={bcvEurChange} />
            </div>
          </div>
        </div>

        {/* Inputs + Copy Icons + Compare Icon Row */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex-1 space-y-3">
            {/* Foreign Currency Input Row */}
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-3 rounded-xl border border-slate-400/55 bg-slate-800/35 px-3.5 py-2.5 sm:py-3 focus-within:border-blue-400 focus-within:bg-slate-900/55 transition-colors">
                <span className="w-8 text-center text-2xl font-bold text-slate-300 select-none shrink-0">
                  {foreignSymbol}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={foreignInput}
                  onChange={(e) => handleForeignChange(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  placeholder={foreignLabel}
                  aria-label={foreignLabel}
                  className="w-full bg-transparent text-lg sm:text-xl font-semibold text-white placeholder:text-slate-400 focus:outline-none tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={() => handleCopy(foreignInput, 'foreign')}
                disabled={!foreignInput}
                title={`Copiar ${foreignLabel}`}
                aria-label={`Copiar ${foreignLabel}`}
                className="p-2 rounded-xl text-slate-200 hover:bg-slate-700/70 hover:text-white disabled:opacity-40 transition-colors cursor-pointer shrink-0"
              >
                {copiedField === 'foreign' ? (
                  <Check className="h-6 w-6 text-emerald-400" />
                ) : (
                  <Copy className="h-6 w-6" />
                )}
              </button>
            </div>

            {/* Bolívares Input Row */}
            <div className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-3 rounded-xl border border-slate-400/55 bg-slate-800/35 px-3.5 py-2.5 sm:py-3 focus-within:border-blue-400 focus-within:bg-slate-900/55 transition-colors">
                <span className="w-8 h-8 rounded-full border-2 border-slate-300 text-slate-300 text-xs font-extrabold flex items-center justify-center select-none shrink-0">
                  Bs
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={vesInput}
                  onChange={(e) => handleVesChange(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  placeholder="Bolívares"
                  aria-label="Bolívares"
                  className="w-full bg-transparent text-lg sm:text-xl font-semibold text-white placeholder:text-slate-400 focus:outline-none tabular-nums"
                />
              </div>
              <button
                type="button"
                onClick={() => handleCopy(vesInput, 'ves')}
                disabled={!vesInput}
                title="Copiar Bolívares"
                aria-label="Copiar Bolívares"
                className="p-2 rounded-xl text-slate-200 hover:bg-slate-700/70 hover:text-white disabled:opacity-40 transition-colors cursor-pointer shrink-0"
              >
                {copiedField === 'ves' ? (
                  <Check className="h-6 w-6 text-emerald-400" />
                ) : (
                  <Copy className="h-6 w-6" />
                )}
              </button>
            </div>
          </div>

          {/* Right Compare / Breakdown Button (matching the docs + magnifier icon) */}
          <button
            type="button"
            onClick={() => setShowCompare((prev) => !prev)}
            title="Comparar en todas las tasas"
            aria-label="Comparar en todas las tasas"
            className={`p-2 rounded-2xl transition-all cursor-pointer shrink-0 flex flex-col items-center justify-center ${
              showCompare
                ? 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-400/50'
                : 'text-slate-200 hover:bg-slate-700/70 hover:text-white'
            }`}
          >
            <CompareDocsIcon className="h-10 w-10 sm:h-11 sm:w-11" />
          </button>
        </div>

        {/* Expandable Comparison Panel */}
        {showCompare && (
          <div className="mt-4 rounded-2xl border border-slate-600/60 bg-slate-900/75 p-4 text-xs space-y-2.5">
            <div className="flex items-center justify-between border-b border-slate-700/70 pb-2">
              <span className="font-bold text-slate-200">
                Comparativa para {foreignSymbol}
                {compareBaseForeign.toFixed(2)} {foreignLabel}
                {compareBaseVes !== null && (
                  <span className="text-slate-400 font-normal">
                    {' '}
                    (Bs.{' '}
                    {compareBaseVes.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                    )
                  </span>
                )}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleCopy(summaryText, 'summary')}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-semibold text-blue-300 cursor-pointer"
                >
                  {copiedField === 'summary' ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copiar
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowCompare(false)}
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="Cerrar comparativa"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <CompareRow
                label="Dólar BCV (Vigente)"
                rate={vigenteUsdRate}
                total={compareBaseForeign * vigenteUsdRate}
              />
              <CompareRow
                label="Euro BCV (Vigente)"
                rate={vigenteEurRate}
                total={compareBaseForeign * vigenteEurRate}
              />
              <CompareRow
                label="USDT Binance P2P"
                rate={usdtPrice}
                total={compareBaseForeign * usdtPrice}
                accent="text-yellow-300"
                className={!rates.bcv_next_day?.is_published ? 'sm:col-span-2' : ''}
              />
              {rates.bcv_next_day?.is_published && (
                <CompareRow
                  label={`BCV ${nextDayShort} (USD)`}
                  rate={nextUsdRate}
                  total={compareBaseForeign * nextUsdRate}
                  accent="text-emerald-300"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Footer Update Timestamps right below the card (matches reference image) */}
      <div className="mt-3 text-center space-y-1 text-xs sm:text-sm font-semibold">
        <p className="text-slate-200">
          Act. BCV:{' '}
          <span className="text-blue-500 font-bold tabular-nums">
            {bcvDisplayDate}
          </span>
          {nextDayActive && (
            <span className="ml-1.5 text-[11px] font-semibold text-emerald-400">
              ({nextDayShort})
            </span>
          )}
        </p>
        <p className="text-slate-200">
          Act. USDT:{' '}
          <span className="text-blue-500 font-bold tabular-nums">
            {usdtDisplayDate}
          </span>
        </p>
      </div>
    </div>
  );
}

function RatePillButton({
  value,
  active,
  onClick,
  className = '',
}: {
  value: number;
  active: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-2 sm:gap-3 rounded-full px-2.5 sm:px-3.5 py-2 sm:py-2.5 shadow-md transition-all duration-200 active:scale-[0.98] cursor-pointer ${
        active
          ? 'bg-[#0057e7] text-white ring-2 ring-blue-400/50 shadow-blue-600/30'
          : 'bg-white text-slate-950 hover:bg-slate-100'
      } ${className}`}
    >
      <span
        className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-black font-black text-xs sm:text-sm flex items-center justify-center shrink-0 select-none ${
          active ? 'text-[#2575fc]' : 'text-white'
        }`}
      >
        Bs.
      </span>
      <span className="flex-1 text-center text-lg sm:text-2xl font-black tracking-tight tabular-nums pr-1">
        {formatRate(value)}
      </span>
    </button>
  );
}

function CompareRow({
  label,
  rate,
  total,
  accent = 'text-slate-100',
  className = '',
}: {
  label: string;
  rate: number;
  total: number;
  accent?: string;
  className?: string;
}) {
  return (
    <div
      className={`flex items-center justify-between rounded-xl bg-slate-950/60 border border-slate-800/80 px-3 py-2 ${className}`}
    >
      <div>
        <span className="text-[11px] text-slate-400 block">{label}</span>
        <span className="text-[10px] text-slate-500 font-mono">
          Tasa: Bs. {formatRate(rate)}
        </span>
      </div>
      <span className={`text-sm font-extrabold tabular-nums ${accent}`}>
        Bs. {total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>
    </div>
  );
}
