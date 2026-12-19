import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import { translations } from '../i18n/translations.ts';
import {
  formatDateTime,
  formatPct,
  formatSignedUsd,
  formatUsd,
  getStatusLabel,
  getStatusTextClass,
  shortenHash,
} from '../lib/format.ts';
import type { Language, PortfolioPayload } from '../types/app.ts';

interface PerformanceViewProps {
  portfolio: PortfolioPayload;
  lang: Language;
}

export function PerformanceView({ portfolio, lang }: PerformanceViewProps) {
  const t = translations[lang];
  const { summary, profitEntries, deposits, withdrawals } = portfolio;

  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  });

  const dailyByDate = useMemo(() => {
    const map = new Map<string, { profit: number; pct: number }>();
    for (const entry of profitEntries) {
      if (entry.entryType !== 'realized') continue;
      const prev = map.get(entry.entryDate) ?? { profit: 0, pct: 0 };
      map.set(entry.entryDate, {
        profit: prev.profit + Number(entry.profitAmount),
        pct: prev.pct + Number(entry.returnPct),
      });
    }
    return map;
  }, [profitEntries]);

  const calendarCells = useMemo(() => {
    const year = calendarMonth.getUTCFullYear();
    const month = calendarMonth.getUTCMonth();
    const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

    const cells: Array<{ day: number | null; dateKey: string | null }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, dateKey: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, dateKey: `${year}-${mm}-${dd}` });
    }
    return cells;
  }, [calendarMonth]);

  const dailyBarData = summary.performanceSeries['30d'].filter((p) => p.dailyProfit !== 0);

  const calendarLocaleMap: Record<Language, string> = {
    en: 'en-US',
    fa: 'fa-IR',
    ar: 'ar-EG',
    hi: 'hi-IN',
    hy: 'hy-AM',
  };

  const monthTitle = calendarMonth.toLocaleDateString(calendarLocaleMap[lang] ?? 'en-US', {
    year: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

  const weekdays =
    lang === 'fa'
      ? ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش']
      : lang === 'ar'
        ? ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س']
        : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const allTransactions = useMemo(() => {
    return [
      ...deposits.map((d) => ({
        id: `d-${d.id}`,
        kind: t.navDeposit,
        asset: d.assetSymbol,
        network: d.network,
        amount: Number(d.verifiedAmount ?? d.submittedAmount),
        status: d.status,
        hash: d.txHash,
        date: d.createdAt,
      })),
      ...withdrawals.map((w) => ({
        id: `w-${w.id}`,
        kind: t.navWithdraw,
        asset: w.assetSymbol,
        network: w.network,
        amount: Number(w.amount),
        status: w.status,
        hash: w.txHash ?? w.destinationAddress,
        date: w.createdAt,
      })),
    ].sort((a, b) => b.date.localeCompare(a.date));
  }, [deposits, withdrawals, t.navDeposit, t.navWithdraw]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold text-[#17191F]">{t.performanceTitle}</h1>
        <p className="text-sm text-slate-500 mt-1">{t.performanceSubtitle}</p>
      </header>

      {/* Distinction: Realized vs Unrealized vs Principal */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
          <div className="text-xs font-medium text-slate-500">{t.cumulativeRealized}</div>
          <div
            className={`mt-2 text-2xl font-bold font-mono-tabular ${
              summary.realizedProfit >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
            }`}
          >
            {formatSignedUsd(summary.realizedProfit, lang)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
          <div className="text-xs font-medium text-slate-500">{t.unrealizedPnl}</div>
          <div className="mt-2 text-2xl font-bold text-[#2563EB] font-mono-tabular">
            {formatSignedUsd(summary.unrealizedProfit, lang)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
          <div className="text-xs font-medium text-slate-500">{t.verifiedDepositsBasis}</div>
          <div className="mt-2 text-2xl font-bold text-[#17191F] font-mono-tabular">
            {formatUsd(Math.max(0, summary.totalDeposits - summary.totalWithdrawals), lang)}
          </div>
        </div>
      </section>

      {/* Daily Profit Bar Chart + Monthly Profit Calendar */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5">
          <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.dailyProfitHistory}</h2>
          {dailyBarData.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 bg-[#F7F8FA] rounded-xl">
              {t.performanceEmptyTitle}
            </div>
          ) : (
            <div className="h-[240px] w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyBarData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    tickLine={false}
                    axisLine={false}
                    width={54}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderRadius: '12px',
                      border: '1px solid #E5E7EB',
                      fontSize: '12px',
                    }}
                    formatter={(val: unknown) => [formatSignedUsd(Number(val ?? 0), lang), t.profitCol]}
                  />
                  <Bar dataKey="dailyProfit" radius={[6, 6, 0, 0]}>
                    {dailyBarData.map((entry, idx) => (
                      <Cell
                        key={`cell-${idx}`}
                        fill={entry.dailyProfit >= 0 ? '#16A36A' : '#E11D48'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-[#17191F]">{t.profitCalendarTitle}</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t.prevMonth}
                onClick={() =>
                  setCalendarMonth(
                    (prev) => new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() - 1, 1)),
                  )
                }
                className="min-h-[36px] min-w-[36px] rounded-lg bg-[#F7F8FA] hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-[#17191F] px-2">{monthTitle}</span>
              <button
                type="button"
                aria-label={t.nextMonth}
                onClick={() =>
                  setCalendarMonth(
                    (prev) => new Date(Date.UTC(prev.getUTCFullYear(), prev.getUTCMonth() + 1, 1)),
                  )
                }
                className="min-h-[36px] min-w-[36px] rounded-lg bg-[#F7F8FA] hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-400 mb-1.5">
            {weekdays.map((wd) => (
              <div key={wd} className="py-1">
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {calendarCells.map((cell, idx) => {
              if (!cell.day || !cell.dateKey) {
                return <div key={`empty-${idx}`} className="h-12 rounded-lg" />;
              }
              const stat = dailyByDate.get(cell.dateKey);
              const isPos = stat && stat.profit > 0;
              const isNeg = stat && stat.profit < 0;
              return (
                <div
                  key={cell.dateKey}
                  className={`h-12 rounded-lg border px-1 py-1 flex flex-col justify-between text-center ${
                    isPos
                      ? 'bg-[#16A36A]/8 border-[#16A36A]/25'
                      : isNeg
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-[#F7F8FA]/60 border-slate-100'
                  }`}
                >
                  <span className="text-[10px] text-slate-500 font-mono-tabular">{cell.day}</span>
                  {stat ? (
                    <span
                      className={`text-[10px] font-semibold font-mono-tabular truncate ${
                        isPos ? 'text-[#16A36A]' : 'text-rose-600'
                      }`}
                    >
                      {stat.profit >= 0 ? '+' : ''}
                      {stat.profit.toFixed(0)}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-300">—</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Daily Profit Ledger Table */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.dailyProfitHistory}</h2>
        {profitEntries.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">{t.noActivityYet}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 px-2 text-start font-medium">{t.dateCol}</th>
                  <th className="py-2.5 px-2 text-start font-medium">{t.typeCol}</th>
                  <th className="py-2.5 px-2 text-end font-medium">{t.basisCol}</th>
                  <th className="py-2.5 px-2 text-end font-medium">{t.returnPctCol}</th>
                  <th className="py-2.5 px-2 text-end font-medium">{t.profitCol}</th>
                  <th className="py-2.5 px-2 text-start font-medium hidden md:table-cell">
                    {t.notesCol}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profitEntries.map((pe) => {
                  const amt = Number(pe.profitAmount);
                  return (
                    <tr key={pe.id} className="hover:bg-[#F7F8FA]/70 transition-colors">
                      <td className="py-3 px-2 font-mono-tabular text-xs text-[#17191F]">
                        {pe.entryDate}
                      </td>
                      <td className="py-3 px-2 text-xs font-medium text-slate-600">
                        {pe.entryType === 'realized' ? t.realizedLabel : t.unrealizedLabel}
                      </td>
                      <td className="py-3 px-2 text-end font-mono-tabular text-xs text-slate-600">
                        {formatUsd(pe.principalBasis, lang)}
                      </td>
                      <td
                        className={`py-3 px-2 text-end font-mono-tabular text-xs font-semibold ${
                          amt >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
                        }`}
                      >
                        {formatPct(pe.returnPct)}
                      </td>
                      <td
                        className={`py-3 px-2 text-end font-mono-tabular text-xs font-semibold ${
                          amt >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
                        }`}
                      >
                        {formatSignedUsd(amt, lang)}
                      </td>
                      <td className="py-3 px-2 text-xs text-slate-500 hidden md:table-cell">
                        {pe.strategyNote || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Complete Transaction History */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.allTransactions}</h2>
        {allTransactions.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">{t.noActivityYet}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {allTransactions.map((tx) => (
              <div key={tx.id} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#17191F]">
                    {tx.kind} · {tx.asset} ({tx.network})
                  </div>
                  <div className="text-xs text-slate-500 font-mono-tabular truncate">
                    {shortenHash(tx.hash)} · {formatDateTime(tx.date, lang)}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="text-sm font-semibold font-mono-tabular text-[#17191F]">
                    {formatUsd(tx.amount, lang)}
                  </div>
                  <div className={`text-xs font-medium ${getStatusTextClass(tx.status)}`}>
                    {getStatusLabel(tx.status, t)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Transparent Risk Disclosure */}
      <section className="bg-[#F7F8FA] rounded-2xl border border-slate-200/80 p-5">
        <div className="flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-semibold text-[#17191F]">{t.riskDisclosureTitle}</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">{t.riskDisclosureBody}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
