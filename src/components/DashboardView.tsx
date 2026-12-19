import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownLeft, ArrowUpRight, Clock, ShieldCheck, TrendingUp } from 'lucide-react';
import { translations } from '../i18n/translations.ts';
import {
  formatDateTime,
  formatSignedUsd,
  formatUsd,
  getStatusLabel,
  getStatusTextClass,
  shortenHash,
} from '../lib/format.ts';
import type {
  ChartRange,
  Language,
  NavTab,
  PortfolioPayload,
  PublicActivityItem,
} from '../types/app.ts';

interface DashboardViewProps {
  portfolio: PortfolioPayload;
  liveActivity?: PublicActivityItem[];
  lang: Language;
  onNavigate: (tab: NavTab) => void;
}

export function DashboardView({
  portfolio,
  liveActivity = [],
  lang,
  onNavigate,
}: DashboardViewProps) {
  const t = translations[lang];
  const [range, setRange] = useState<ChartRange>('30d');

  const { summary, deposits, withdrawals } = portfolio;
  const chartData = summary.performanceSeries[range];

  const pendingDeposits = useMemo(
    () => deposits.filter((d) => d.status === 'pending'),
    [deposits],
  );

  const recentTransactions = useMemo(() => {
    const items = [
      ...deposits.map((d) => ({
        key: `dep-${d.id}`,
        kind: 'deposit' as const,
        asset: d.assetSymbol,
        network: d.network,
        amount: Number(d.verifiedAmount ?? d.submittedAmount),
        status: d.status,
        hash: d.txHash,
        createdAt: d.createdAt,
      })),
      ...withdrawals.map((w) => ({
        key: `wd-${w.id}`,
        kind: 'withdrawal' as const,
        asset: w.assetSymbol,
        network: w.network,
        amount: Number(w.amount),
        status: w.status,
        hash: w.txHash ?? w.destinationAddress,
        createdAt: w.createdAt,
      })),
    ];
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
  }, [deposits, withdrawals]);

  const returnOnPrincipalPct =
    summary.totalDeposits > 0
      ? ((summary.realizedProfit / summary.totalDeposits) * 100).toFixed(2)
      : '0.00';

  return (
    <div className="space-y-6">
      {/* Primary Portfolio Valuation & Actions */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-[0_1px_3px_rgba(16,24,40,0.04),0_6px_20px_rgba(16,24,40,0.03)] p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <span className="text-sm font-medium text-slate-500">
                {t.totalPortfolioValue}
              </span>
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>{t.investmentStatus}:</span>
                <span className={`font-semibold ${getStatusTextClass(summary.investmentStatus)}`}>
                  {getStatusLabel(summary.investmentStatus, t)}
                </span>
              </div>
            </div>

            <div className="mt-3 flex items-baseline gap-4 flex-wrap">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#17191F] font-mono-tabular">
                {formatUsd(summary.totalPortfolioValue, lang)}
              </h1>
              <span
                className={`text-sm font-semibold font-mono-tabular ${
                  summary.realizedProfit >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
                }`}
              >
                {formatSignedUsd(summary.realizedProfit, lang)} ({returnOnPrincipalPct}%)
              </span>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500">
              <span>
                {t.availableToWithdraw}:{' '}
                <strong className="text-[#17191F] font-mono-tabular">
                  {formatUsd(summary.availableBalance, lang)}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">
                |
              </span>
              <span>
                {t.unrealizedProfit}:{' '}
                <strong className="text-[#2563EB] font-mono-tabular">
                  {formatSignedUsd(summary.unrealizedProfit, lang)}
                </strong>
              </span>
              {pendingDeposits.length > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    |
                  </span>
                  <span className="inline-flex items-center gap-1 text-[#2563EB] font-medium">
                    <Clock className="w-3.5 h-3.5" />
                    {t.pendingDepositsNote}: {pendingDeposits.length}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onNavigate('deposit')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-sm font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowDownLeft className="w-4 h-4" />
              {t.quickDeposit}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('withdraw')}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#F7F8FA] hover:bg-slate-100 text-[#17191F] border border-slate-200/80 text-sm font-semibold transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
              {t.quickWithdraw}
            </button>
          </div>
        </div>

        {/* Today & Realized Yield Summary Card */}
        <div className="lg:col-span-4 bg-[#F7F8FA] rounded-2xl border border-slate-200/80 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-500">{t.todayRealizedProfit}</span>
              <TrendingUp className="w-4 h-4 text-[#16A36A]" />
            </div>
            <div
              className={`mt-3 text-2xl sm:text-3xl font-bold font-mono-tabular ${
                summary.todayRealizedProfit >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
              }`}
            >
              {formatSignedUsd(summary.todayRealizedProfit, lang)}
            </div>
          </div>

          <div className="mt-6 space-y-2.5 text-sm">
            <div className="flex items-center justify-between py-2 border-t border-slate-200/70">
              <span className="text-slate-500">{t.actualAccumulatedProfit}</span>
              <span className="font-semibold text-[#17191F] font-mono-tabular">
                {formatSignedUsd(summary.realizedProfit, lang)}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-t border-slate-200/70">
              <span className="text-slate-500">{t.referralEarnings}</span>
              <span className="font-semibold text-[#17191F] font-mono-tabular">
                {formatUsd(summary.referralCredits, lang)}
              </span>
            </div>
            {(summary.welcomeBonusCredits ?? 0) > 0 && (
              <div className="flex items-center justify-between py-2 border-t border-slate-200/70">
                <span className="text-slate-500">{t.welcomeBonusLabel}</span>
                <span className="font-semibold text-[#16A36A] font-mono-tabular">
                  +{formatUsd(summary.welcomeBonusCredits ?? 0, lang)}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 4 Financial Metric Cards */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.totalDeposits}</div>
          <div className="mt-2 text-lg sm:text-xl font-bold text-[#17191F] font-mono-tabular">
            {formatUsd(summary.totalDeposits, lang)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.totalWithdrawals}</div>
          <div className="mt-2 text-lg sm:text-xl font-bold text-[#17191F] font-mono-tabular">
            {formatUsd(summary.totalWithdrawals, lang)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.actualAccumulatedProfit}</div>
          <div
            className={`mt-2 text-lg sm:text-xl font-bold font-mono-tabular ${
              summary.realizedProfit >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
            }`}
          >
            {formatSignedUsd(summary.realizedProfit, lang)}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
          <div className="text-xs font-medium text-slate-500">{t.todayRealizedProfit}</div>
          <div
            className={`mt-2 text-lg sm:text-xl font-bold font-mono-tabular ${
              summary.todayRealizedProfit >= 0 ? 'text-[#16A36A]' : 'text-rose-600'
            }`}
          >
            {formatSignedUsd(summary.todayRealizedProfit, lang)}
          </div>
        </div>
      </section>

      {/* Portfolio Performance Chart */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-[#17191F]">
              {t.performanceOverview}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t.equityValue} · {t.netPrincipal}
            </p>
          </div>

          <div
            className="inline-flex items-center p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 self-start"
            role="tablist"
            aria-label="Performance timeframe"
          >
            {(['7d', '30d', '90d', 'all'] as ChartRange[]).map((key) => {
              const labelMap: Record<ChartRange, string> = {
                '7d': t.range7d,
                '30d': t.range30d,
                '90d': t.range90d,
                all: t.rangeAll,
              };
              const active = range === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRange(key)}
                  className={`px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-white text-[#17191F] shadow-sm'
                      : 'text-slate-500 hover:text-[#17191F]'
                  }`}
                >
                  {labelMap[key]}
                </button>
              );
            })}
          </div>
        </div>

        {chartData.length === 0 ? (
          <div className="py-14 px-4 text-center rounded-xl bg-[#F7F8FA] border border-dashed border-slate-200">
            <p className="text-sm font-semibold text-[#17191F]">{t.performanceEmptyTitle}</p>
            <p className="text-xs text-slate-500 max-w-md mx-auto mt-1.5 leading-relaxed">
              {t.performanceEmptyDesc}
            </p>
          </div>
        ) : (
          <div className="h-[260px] sm:h-[300px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="emeraldEquityGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#16A36A" stopOpacity={0.18} />
                    <stop offset="100%" stopColor="#16A36A" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" vertical={false} />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  tickLine={false}
                  axisLine={false}
                  width={64}
                  tickFormatter={(v) => `$${Number(v).toLocaleString()}`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderRadius: '12px',
                    border: '1px solid #E5E7EB',
                    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)',
                    fontSize: '12px',
                  }}
                  formatter={(value: unknown, name?: string | number) => {
                    const num = Number(value ?? 0);
                    const key = String(name ?? '');
                    const label =
                      key === 'portfolioValue'
                        ? t.equityValue
                        : key === 'netPrincipal'
                          ? t.netPrincipal
                          : t.realizedCumulative;
                    return [formatUsd(num, lang), label];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="portfolioValue"
                  stroke="#16A36A"
                  strokeWidth={2.25}
                  fill="url(#emeraldEquityGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="netPrincipal"
                  stroke="#2563EB"
                  strokeWidth={1.5}
                  strokeDasharray="4 4"
                  fill="none"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      {/* Recent Ledger Activity */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-base sm:text-lg font-semibold text-[#17191F]">{t.recentActivity}</h2>
          <button
            type="button"
            onClick={() => onNavigate('performance')}
            className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.allTransactions}
          </button>
        </div>

        {recentTransactions.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">{t.noActivityYet}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentTransactions.map((item) => (
              <div
                key={item.key}
                className="py-3.5 flex items-center justify-between gap-4 min-h-[56px]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#F7F8FA] border border-slate-200/70 flex items-center justify-center shrink-0">
                    {item.kind === 'deposit' ? (
                      <ArrowDownLeft className="w-4 h-4 text-[#16A36A]" />
                    ) : (
                      <ArrowUpRight className="w-4 h-4 text-[#2563EB]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#17191F] truncate">
                      {item.kind === 'deposit' ? t.navDeposit : t.navWithdraw} · {item.asset}
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-1.5 truncate">
                      <span>{item.network}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{shortenHash(item.hash)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateTime(item.createdAt, lang)}</span>
                    </div>
                  </div>
                </div>

                <div className="text-end shrink-0">
                  <div className="text-sm font-semibold text-[#17191F] font-mono-tabular">
                    {item.kind === 'deposit' ? '+' : '-'}
                    {formatUsd(item.amount, lang)}
                  </div>
                  <div className={`text-xs font-medium ${getStatusTextClass(item.status)}`}>
                    {getStatusLabel(item.status, t)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Real Anonymized Verified Platform Settlements (only shown when live verified transactions exist) */}
      {liveActivity.length > 0 && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <h2 className="text-sm font-semibold text-[#17191F] flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
              {t.liveActivityTitle}
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {liveActivity.slice(0, 8).map((act) => (
              <div
                key={act.id}
                className="p-3 rounded-xl bg-[#F7F8FA] border border-slate-200/70 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#17191F] truncate">{act.memberLabel}</div>
                  <div className="text-[11px] text-slate-500">
                    {act.type === 'deposit' ? t.navDeposit : t.navWithdraw} · {act.assetSymbol} ({act.network})
                  </div>
                </div>
                <div
                  className={`font-mono-tabular font-bold shrink-0 ${
                    act.type === 'deposit' ? 'text-[#16A36A]' : 'text-[#2563EB]'
                  }`}
                >
                  {act.type === 'deposit' ? '+' : '-'}
                  {formatUsd(act.amount, lang)}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
