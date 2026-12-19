import { useMemo, useState, type FormEvent } from 'react';
import { Banknote, Clock, ShieldCheck } from 'lucide-react';
import { translations } from '../i18n/translations.ts';
import {
  formatDateTime,
  formatIrr,
  formatUsd,
  getStatusLabel,
  getStatusTextClass,
  shortenHash,
} from '../lib/format.ts';
import type {
  ExchangeConfig,
  ExchangeOrder,
  Language,
  SupportedAsset,
  WithdrawalRecord,
} from '../types/app.ts';

interface WithdrawViewProps {
  assets: SupportedAsset[];
  withdrawals: WithdrawalRecord[];
  exchangeOrders: ExchangeOrder[];
  exchangeConfig: ExchangeConfig;
  availableBalance: number;
  lockedBalance: number;
  nextUnlockAt: string | null;
  lang: Language;
  onSubmitWithdrawal: (payload: {
    assetSymbol: string;
    network: string;
    destinationAddress: string;
    amount: string;
  }) => Promise<void>;
  onSubmitRialExchange: (payload: {
    targetCurrency: 'IRR' | 'AMD';
    fromAsset: string;
    usdAmount: string;
    destinationSheba: string;
    bankHolderName: string;
  }) => Promise<void>;
}

export function WithdrawView({
  assets,
  withdrawals,
  exchangeOrders,
  exchangeConfig,
  availableBalance,
  lockedBalance,
  nextUnlockAt,
  lang,
  onSubmitWithdrawal,
  onSubmitRialExchange,
}: WithdrawViewProps) {
  const t = translations[lang];
  const [mode, setMode] = useState<'crypto' | 'fiat'>('crypto');

  const uniqueSymbols = useMemo(
    () => Array.from(new Set(assets.map((a) => a.symbol))),
    [assets],
  );
  const [selectedSymbol, setSelectedSymbol] = useState(uniqueSymbols[0] ?? 'USDT');
  const networks = useMemo(
    () => assets.filter((a) => a.symbol === selectedSymbol),
    [assets, selectedSymbol],
  );
  const [selectedNetwork, setSelectedNetwork] = useState(networks[0]?.network ?? 'TRC20');
  const activeAsset = useMemo(
    () => networks.find((a) => a.network === selectedNetwork) ?? networks[0] ?? assets[0],
    [networks, selectedNetwork, assets],
  );

  // Crypto withdrawal form state
  const [destinationAddress, setDestinationAddress] = useState('');
  const [amount, setAmount] = useState('');
  const [acceptedLockup, setAcceptedLockup] = useState(false);
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Fiat exchange form state (IRR & AMD)
  const [targetFiat, setTargetFiat] = useState<'IRR' | 'AMD'>('IRR');
  const [fiatAsset, setFiatAsset] = useState<'USDT' | 'USDC'>('USDT');
  const [fiatUsdAmount, setFiatUsdAmount] = useState('');
  const [fiatDestination, setFiatDestination] = useState('');
  const [bankHolderName, setBankHolderName] = useState('');
  const [fiatAcceptedLockup, setFiatAcceptedLockup] = useState(false);
  const [submittingFiat, setSubmittingFiat] = useState(false);
  const [fiatFeedback, setFiatFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const feeNum = Number(activeAsset?.withdrawalFee ?? 0);
  const minNum = Number(activeAsset?.minWithdrawal ?? 10);
  const amountNum = Number(amount || 0);
  const netNum = Math.max(0, amountNum - feeNum);

  const activeFiatEnabled =
    targetFiat === 'AMD' ? exchangeConfig.amdEnabled !== false : exchangeConfig.enabled;
  const activeFiatRate =
    targetFiat === 'AMD' ? exchangeConfig.rateAmd ?? 395 : exchangeConfig.rateIrr;
  const activeFiatFeePct =
    targetFiat === 'AMD' ? exchangeConfig.amdFeePct ?? 0.01 : exchangeConfig.feePct;

  const fiatUsdNum = Number(fiatUsdAmount || 0);
  const estimatedNetFiat =
    fiatUsdNum > 0 ? Math.floor(fiatUsdNum * (1 - activeFiatFeePct) * activeFiatRate) : 0;
  const estimatedNetToman = Math.floor(estimatedNetFiat / 10);

  const handleSymbolChange = (sym: string) => {
    setSelectedSymbol(sym);
    const first = assets.find((a) => a.symbol === sym)?.network;
    if (first) setSelectedNetwork(first);
  };

  const handleReview = (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!acceptedLockup) {
      setFeedback({ type: 'err', msg: t.lockupAgreementTitle });
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum < minNum) {
      setFeedback({ type: 'err', msg: `${t.minWithdrawal}: ${minNum} ${activeAsset?.symbol}` });
      return;
    }
    if (amountNum > availableBalance) {
      setFeedback({ type: 'err', msg: t.insufficientBalance });
      return;
    }
    if (!destinationAddress.trim()) {
      setFeedback({ type: 'err', msg: t.destinationPlaceholder });
      return;
    }
    setConfirmStep(true);
  };

  const handleConfirmSubmit = async () => {
    if (!activeAsset) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitWithdrawal({
        assetSymbol: activeAsset.symbol,
        network: activeAsset.network,
        destinationAddress: destinationAddress.trim(),
        amount: amountNum.toFixed(2),
      });
      setConfirmStep(false);
      setDestinationAddress('');
      setAmount('');
      setFeedback({
        type: 'ok',
        msg: 'Withdrawal request submitted for server-side review.',
      });
    } catch (err) {
      setConfirmStep(false);
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Withdrawal submission failed',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitFiat = async (e: FormEvent) => {
    e.preventDefault();
    setFiatFeedback(null);

    if (!fiatAcceptedLockup) {
      setFiatFeedback({ type: 'err', msg: t.lockupAgreementTitle });
      return;
    }
    if (!Number.isFinite(fiatUsdNum) || fiatUsdNum < 10) {
      setFiatFeedback({ type: 'err', msg: 'Minimum exchange amount is $10.00' });
      return;
    }
    if (fiatUsdNum > availableBalance) {
      setFiatFeedback({ type: 'err', msg: t.insufficientBalance });
      return;
    }
    const cleanDest = fiatDestination.replace(/\s+/g, '').toUpperCase();
    if (targetFiat === 'IRR') {
      if (!/^IR\d{24}$/.test(cleanDest)) {
        setFiatFeedback({
          type: 'err',
          msg: 'Invalid Sheba (IBAN). Format: IR followed by 24 digits.',
        });
        return;
      }
    } else {
      if (!/^(AM[A-Z0-9]{18,30}|\d{12,20}|[A-Z0-9\-]{8,32})$/i.test(cleanDest)) {
        setFiatFeedback({
          type: 'err',
          msg: 'Invalid Armenian IBAN (AM...), ArCa card, or bank account number.',
        });
        return;
      }
    }
    if (bankHolderName.trim().length < 2) {
      setFiatFeedback({ type: 'err', msg: t.bankHolderPlaceholder });
      return;
    }

    setSubmittingFiat(true);
    try {
      await onSubmitRialExchange({
        targetCurrency: targetFiat,
        fromAsset: fiatAsset,
        usdAmount: fiatUsdNum.toFixed(2),
        destinationSheba: cleanDest,
        bankHolderName: bankHolderName.trim(),
      });
      setFiatUsdAmount('');
      setFiatDestination('');
      setBankHolderName('');
      setFiatFeedback({
        type: 'ok',
        msg: `${targetFiat} exchange order submitted for settlement.`,
      });
    } catch (err) {
      setFiatFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Exchange request failed',
      });
    } finally {
      setSubmittingFiat(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191F]">{t.withdrawTitle}</h1>
          <p className="text-sm text-slate-500 mt-1">{t.withdrawSubtitle}</p>
        </div>

        <div className="inline-flex p-1 bg-white rounded-xl border border-slate-200/80 gap-1 self-start">
          <button
            type="button"
            onClick={() => setMode('crypto')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'crypto'
                ? 'bg-[#17191F] text-white'
                : 'text-slate-600 hover:text-[#17191F]'
            }`}
          >
            {t.cryptoWithdrawTab}
          </button>
          <button
            type="button"
            onClick={() => setMode('fiat')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'fiat'
                ? 'bg-[#16A36A] text-white'
                : 'text-slate-600 hover:text-[#17191F]'
            }`}
          >
            {t.rialExchangeTab}
          </button>
        </div>
      </header>

      {/* Balance & 48-Hour Settlement Lock-up Summary */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex items-center justify-between gap-4">
          <span className="text-xs font-medium text-slate-500">{t.availableToWithdraw}</span>
          <span className="text-xl font-bold text-[#16A36A] font-mono-tabular">
            {formatUsd(availableBalance, lang)}
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
              {t.lockedBalanceLabel}
            </div>
            {nextUnlockAt && (
              <div className="text-[11px] text-slate-500 mt-0.5">
                {t.unlocksAtLabel}: {formatDateTime(nextUnlockAt, lang)}
              </div>
            )}
          </div>
          <span className="text-xl font-bold text-[#17191F] font-mono-tabular">
            {formatUsd(lockedBalance, lang)}
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Form Column */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
          {mode === 'crypto' ? (
            !confirmStep ? (
              <form onSubmit={handleReview} className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t.selectCurrency}
                    </label>
                    <div className="flex p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 gap-1">
                      {uniqueSymbols.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => handleSymbolChange(sym)}
                          className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            selectedSymbol === sym
                              ? 'bg-white text-[#17191F] shadow-sm'
                              : 'text-slate-500 hover:text-[#17191F]'
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                      {t.selectNetwork}
                    </label>
                    <select
                      value={activeAsset?.network ?? ''}
                      onChange={(e) => setSelectedNetwork(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm text-[#17191F] focus:outline-none focus:border-[#16A36A]"
                    >
                      {networks.map((n) => (
                        <option key={n.network} value={n.network}>
                          {n.network} — {n.networkLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t.destinationAddress}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={destinationAddress}
                    onChange={(e) => setDestinationAddress(e.target.value)}
                    placeholder={t.destinationPlaceholder}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-600">
                      {t.withdrawAmount} ({activeAsset?.symbol})
                    </label>
                    <button
                      type="button"
                      onClick={() => setAmount(availableBalance.toFixed(2))}
                      className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Max
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min={minNum}
                    required
                    dir="ltr"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={`Min ${minNum}`}
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white"
                  />
                </div>

                <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-2 text-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span>{t.minWithdrawal}</span>
                    <span className="font-mono-tabular text-[#17191F]">
                      {minNum} {activeAsset?.symbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-slate-500">
                    <span>{t.networkFee}</span>
                    <span className="font-mono-tabular text-[#17191F]">
                      {feeNum.toFixed(2)} {activeAsset?.symbol}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200/80 font-semibold text-sm text-[#17191F]">
                    <span>{t.netPayout}</span>
                    <span className="font-mono-tabular text-[#16A36A]">
                      {netNum.toFixed(2)} {activeAsset?.symbol}
                    </span>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/80 space-y-2.5">
                  <div className="text-xs font-semibold text-[#17191F]">{t.lockupAgreementTitle}</div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{t.lockupAgreementBody}</p>
                  <label className="flex items-start gap-2.5 text-xs text-[#17191F] font-medium cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={acceptedLockup}
                      onChange={(e) => setAcceptedLockup(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 accent-[#16A36A]"
                    />
                    <span>{t.lockupCheckboxLabel}</span>
                  </label>
                </div>

                {feedback && (
                  <div
                    className={`p-3 rounded-xl text-xs border ${
                      feedback.type === 'ok'
                        ? 'bg-[#16A36A]/8 border-[#16A36A]/25 text-[#16A36A]'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {feedback.msg}
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {t.reviewWithdrawal}
                </button>
              </form>
            ) : (
              <div className="space-y-5">
                <div className="flex items-center gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#16A36A]" />
                  <h2 className="text-base font-bold text-[#17191F]">{t.confirmWithdrawalTitle}</h2>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{t.confirmWithdrawalNotice}</p>

                <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/80 space-y-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t.selectCurrency}</span>
                    <span className="font-semibold text-[#17191F]">
                      {activeAsset?.symbol} · {activeAsset?.network}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500 shrink-0">{t.destinationAddress}</span>
                    <span dir="ltr" className="font-mono-tabular text-[#17191F] break-all text-end">
                      {destinationAddress}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t.withdrawAmount}</span>
                    <span className="font-mono-tabular font-semibold text-[#17191F]">
                      {formatUsd(amountNum, lang)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">{t.networkFee}</span>
                    <span className="font-mono-tabular text-slate-600">
                      -{formatUsd(feeNum, lang)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold">
                    <span className="text-[#17191F]">{t.netPayout}</span>
                    <span className="font-mono-tabular text-[#16A36A]">
                      {formatUsd(netNum, lang)}
                    </span>
                  </div>
                </div>

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setConfirmStep(false)}
                    disabled={submitting}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm font-semibold text-[#17191F] hover:bg-slate-100 cursor-pointer"
                  >
                    {t.cancel}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmSubmit}
                    disabled={submitting}
                    className="flex-1 min-h-[44px] rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? t.submitting : t.confirmAndSubmit}
                  </button>
                </div>
              </div>
            )
          ) : (
            /* Iranian Rial (IRR) & Armenian Dram (AMD) Exchange Desk */
            <form onSubmit={handleSubmitFiat} className="space-y-5">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <h2 className="text-base font-semibold text-[#17191F] flex items-center gap-2">
                  <Banknote className="w-4 h-4 text-[#16A36A]" />
                  {t.rialExchangeTitle}
                </h2>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.targetFiatLabel}
                </label>
                <div className="flex p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTargetFiat('IRR');
                      setFiatDestination('');
                      setFiatFeedback(null);
                    }}
                    className={`flex-1 min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      targetFiat === 'IRR'
                        ? 'bg-white text-[#17191F] shadow-sm'
                        : 'text-slate-500 hover:text-[#17191F]'
                    }`}
                  >
                    IRR / Toman (ایران)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetFiat('AMD');
                      setFiatDestination('');
                      setFiatFeedback(null);
                    }}
                    className={`flex-1 min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      targetFiat === 'AMD'
                        ? 'bg-white text-[#17191F] shadow-sm'
                        : 'text-slate-500 hover:text-[#17191F]'
                    }`}
                  >
                    AMD Dram (ՀՀ Դրամ / درام)
                  </button>
                </div>
              </div>

              {!activeFiatEnabled && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  {targetFiat} exchange settlement is currently paused by the operator.
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70">
                  <div className="text-slate-500">{t.rialRateLabel}</div>
                  <div className="mt-1 font-bold font-mono-tabular text-[#17191F]">
                    {formatIrr(activeFiatRate)} {targetFiat} / $1
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70">
                  <div className="text-slate-500">{t.exchangeFeeLabel}</div>
                  <div className="mt-1 font-bold font-mono-tabular text-[#2563EB]">
                    {(activeFiatFeePct * 100).toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                    {t.selectCurrency}
                  </label>
                  <div className="flex p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 gap-1">
                    {(['USDT', 'USDC'] as const).map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => setFiatAsset(sym)}
                        className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          fiatAsset === sym
                            ? 'bg-white text-[#17191F] shadow-sm'
                            : 'text-slate-500 hover:text-[#17191F]'
                        }`}
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-600">
                      {t.withdrawAmount} (USD)
                    </label>
                    <button
                      type="button"
                      onClick={() => setFiatUsdAmount(availableBalance.toFixed(2))}
                      className="text-xs font-semibold text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Max
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="10"
                    required
                    dir="ltr"
                    value={fiatUsdAmount}
                    onChange={(e) => setFiatUsdAmount(e.target.value)}
                    placeholder="Min 10.00"
                    className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {targetFiat === 'AMD' ? t.amdAccountLabel : t.shebaLabel}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={fiatDestination}
                  onChange={(e) => setFiatDestination(e.target.value.toUpperCase())}
                  placeholder={targetFiat === 'AMD' ? t.amdAccountPlaceholder : t.shebaPlaceholder}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.bankHolderLabel}
                </label>
                <input
                  type="text"
                  required
                  value={bankHolderName}
                  onChange={(e) => setBankHolderName(e.target.value)}
                  placeholder={t.bankHolderPlaceholder}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white"
                />
              </div>

              <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-2 text-xs">
                {targetFiat === 'IRR' ? (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">{t.estimatedIrrReceive}</span>
                      <span className="font-mono-tabular font-bold text-sm text-[#16A36A]">
                        {formatIrr(estimatedNetFiat)} IRR
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1.5 border-t border-slate-200/70">
                      <span className="text-slate-500">{t.estimatedTomanReceive}</span>
                      <span className="font-mono-tabular font-semibold text-[#17191F]">
                        {formatIrr(estimatedNetToman)} IRT
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">{t.estimatedAmdReceive}</span>
                    <span className="font-mono-tabular font-bold text-sm text-[#16A36A]">
                      {formatIrr(estimatedNetFiat)} AMD
                    </span>
                  </div>
                )}
              </div>

              <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/80 space-y-2.5">
                <div className="text-xs font-semibold text-[#17191F]">{t.lockupAgreementTitle}</div>
                <p className="text-[11px] text-slate-600 leading-relaxed">{t.lockupAgreementBody}</p>
                <label className="flex items-start gap-2.5 text-xs text-[#17191F] font-medium cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={fiatAcceptedLockup}
                    onChange={(e) => setFiatAcceptedLockup(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 accent-[#16A36A]"
                  />
                  <span>{t.lockupCheckboxLabel}</span>
                </label>
              </div>

              {fiatFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs border ${
                    fiatFeedback.type === 'ok'
                      ? 'bg-[#16A36A]/8 border-[#16A36A]/25 text-[#16A36A]'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {fiatFeedback.msg}
                </div>
              )}

              <button
                type="submit"
                disabled={submittingFiat || !activeFiatEnabled}
                className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#16A36A] hover:bg-[#138A59] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {submittingFiat ? t.submitting : t.submitRialExchange}
              </button>
            </form>
          )}
        </section>

        {/* Right History Column */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-6">
          {mode === 'crypto' ? (
            <div>
              <h2 className="text-base font-semibold text-[#17191F] mb-4">
                {t.withdrawalHistoryTitle}
              </h2>
              {withdrawals.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {withdrawals.map((wd) => (
                    <div key={wd.id} className="py-3.5 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#17191F]">
                          {wd.assetSymbol} · {wd.network}
                        </div>
                        <div className="text-xs text-slate-500 font-mono-tabular truncate mt-0.5">
                          {shortenHash(wd.destinationAddress, 8, 6)} · {formatDateTime(wd.createdAt, lang)}
                        </div>
                        {wd.txHash && (
                          <div className="text-[11px] text-[#2563EB] font-mono-tabular mt-0.5">
                            Tx: {shortenHash(wd.txHash, 8, 6)}
                          </div>
                        )}
                      </div>
                      <div className="text-end shrink-0">
                        <div className="text-sm font-semibold text-[#17191F] font-mono-tabular">
                          {formatUsd(wd.amount, lang)}
                        </div>
                        <div className={`text-xs font-semibold ${getStatusTextClass(wd.status)}`}>
                          {getStatusLabel(wd.status, t)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div>
              <h2 className="text-base font-semibold text-[#17191F] mb-4">
                {t.rialOrdersHistory}
              </h2>
              {exchangeOrders.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {exchangeOrders.map((ord) => {
                    const fiatCode = ord.targetCurrency || 'IRR';
                    return (
                      <div key={ord.id} className="py-3.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[#17191F]">
                            {ord.fromAsset} → {fiatCode} · {formatUsd(ord.usdAmount, lang)}
                          </div>
                          <div dir="ltr" className="text-xs text-slate-500 font-mono-tabular truncate mt-0.5">
                            {shortenHash(ord.destinationSheba, 6, 6)} · {ord.bankHolderName}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {formatDateTime(ord.createdAt, lang)}
                            {ord.settlementRef ? ` · Ref: ${ord.settlementRef}` : ''}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="text-sm font-semibold text-[#17191F] font-mono-tabular">
                            {formatIrr(ord.netIrrAmount)} {fiatCode}
                          </div>
                          <div className={`text-xs font-semibold ${getStatusTextClass(ord.status)}`}>
                            {getStatusLabel(ord.status, t)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
