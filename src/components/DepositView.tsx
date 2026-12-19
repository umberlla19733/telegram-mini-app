import { useMemo, useState, type FormEvent } from 'react';
import { Check, ClipboardPaste, Copy, Gift, RefreshCw, ShieldCheck } from 'lucide-react';
import { translations } from '../i18n/translations.ts';
import {
  formatDateTime,
  formatUsd,
  getStatusLabel,
  getStatusTextClass,
  shortenHash,
} from '../lib/format.ts';
import type { DepositRecord, Language, SupportedAsset } from '../types/app.ts';
import { QrCodeBox } from './QrCodeBox.tsx';

interface DepositViewProps {
  assets: SupportedAsset[];
  deposits: DepositRecord[];
  welcomeBonusEnabled?: boolean;
  welcomeBonusMin?: number;
  welcomeBonusAmount?: number;
  welcomeBonusCredits?: number;
  lang: Language;
  onSubmitDeposit: (payload: {
    assetSymbol: string;
    network: string;
    txHash: string;
    submittedAmount?: string;
  }) => Promise<void>;
  onRecheckDeposit: (depositId: number) => Promise<void>;
}

export function DepositView({
  assets,
  deposits,
  welcomeBonusEnabled = true,
  welcomeBonusMin = 300,
  welcomeBonusAmount = 200,
  welcomeBonusCredits = 0,
  lang,
  onSubmitDeposit,
  onRecheckDeposit,
}: DepositViewProps) {
  const t = translations[lang];

  const uniqueSymbols = useMemo(
    () => Array.from(new Set(assets.map((a) => a.symbol))),
    [assets],
  );

  const [selectedSymbol, setSelectedSymbol] = useState<string>(uniqueSymbols[0] ?? 'USDT');
  const networksForSymbol = useMemo(
    () => assets.filter((a) => a.symbol === selectedSymbol),
    [assets, selectedSymbol],
  );

  const [selectedNetwork, setSelectedNetwork] = useState<string>(
    networksForSymbol[0]?.network ?? 'TRC20',
  );

  const activeAsset = useMemo(
    () =>
      networksForSymbol.find((a) => a.network === selectedNetwork) ??
      networksForSymbol[0] ??
      assets[0],
    [networksForSymbol, selectedNetwork, assets],
  );

  const [txHash, setTxHash] = useState('');
  const [amount, setAmount] = useState('');
  const [acceptedLockup, setAcceptedLockup] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [recheckingId, setRecheckingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const handleSymbolChange = (sym: string) => {
    setSelectedSymbol(sym);
    const firstNet = assets.find((a) => a.symbol === sym)?.network;
    if (firstNet) setSelectedNetwork(firstNet);
  };

  const handleCopy = async () => {
    if (!activeAsset) return;
    try {
      await navigator.clipboard.writeText(activeAsset.depositAddress);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback omitted in restricted iframes
    }
  };

  const handlePasteTx = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) setTxHash(text.trim());
    } catch {
      // Clipboard read may be blocked by browser permissions
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeAsset) return;
    if (!acceptedLockup) {
      setFeedback({ type: 'err', msg: t.lockupAgreementTitle });
      return;
    }
    setFeedback(null);
    setSubmitting(true);
    try {
      await onSubmitDeposit({
        assetSymbol: activeAsset.symbol,
        network: activeAsset.network,
        txHash: txHash.trim(),
        submittedAmount: amount.trim() || undefined,
      });
      setTxHash('');
      setAmount('');
      setFeedback({
        type: 'ok',
        msg: 'Transaction submitted and checked on-chain. Confirmed deposits update automatically in your portfolio.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to submit deposit',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecheck = async (id: number) => {
    setRecheckingId(id);
    try {
      await onRecheckDeposit(id);
    } finally {
      setRecheckingId(null);
    }
  };

  const isPlaceholderAddress =
    activeAsset &&
    (activeAsset.depositAddress.includes('CONFIGURE_') || /^0x0+$/.test(activeAsset.depositAddress));

  const hasPriorConfirmedDeposit = deposits.some((d) => d.status === 'confirmed');

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl sm:text-2xl font-bold text-[#17191F]">{t.depositTitle}</h1>
        <p className="text-sm text-slate-500 mt-1">{t.depositSubtitle}</p>
      </header>

      {(welcomeBonusCredits > 0 || (welcomeBonusEnabled && !hasPriorConfirmedDeposit && welcomeBonusAmount > 0)) && (
        <section className="bg-white rounded-2xl border border-[#16A36A]/30 p-4 sm:p-5 flex items-start gap-3.5">
          <div className="w-9 h-9 rounded-xl bg-[#16A36A]/10 text-[#16A36A] flex items-center justify-center shrink-0">
            <Gift className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            {welcomeBonusCredits > 0 ? (
              <>
                <div className="text-sm font-bold text-[#16A36A]">
                  {t.welcomeBonusCredited}: +{formatUsd(welcomeBonusCredits, lang)}
                </div>
                <p className="text-xs text-slate-600 mt-0.5">{t.welcomeBonusTitle}</p>
              </>
            ) : (
              <>
                <div className="text-sm font-bold text-[#17191F]">
                  {t.welcomeBonusTitle} ·{' '}
                  <span className="text-[#16A36A] font-mono-tabular">
                    +{formatUsd(welcomeBonusAmount, lang)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {t.welcomeBonusDesc
                    .replace('{min}', formatUsd(welcomeBonusMin, lang))
                    .replace('{bonus}', formatUsd(welcomeBonusAmount, lang))}
                </p>
              </>
            )}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Network selection & Official Wallet Address */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-2">
              {t.selectCurrency}
            </label>
            <div className="inline-flex p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 gap-1">
              {uniqueSymbols.map((sym) => {
                const active = selectedSymbol === sym;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => handleSymbolChange(sym)}
                    className={`min-h-[40px] px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-white text-[#17191F] shadow-sm'
                        : 'text-slate-500 hover:text-[#17191F]'
                    }`}
                  >
                    {sym}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-2">
              {t.selectNetwork}
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {networksForSymbol.map((asset) => {
                const active = activeAsset?.network === asset.network;
                return (
                  <button
                    key={`${asset.symbol}-${asset.network}`}
                    type="button"
                    onClick={() => setSelectedNetwork(asset.network)}
                    className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-start transition-colors cursor-pointer ${
                      active
                        ? 'border-[#16A36A] bg-[#16A36A]/5 text-[#17191F]'
                        : 'border-slate-200/80 bg-[#F7F8FA] text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-sm font-semibold">{asset.network}</div>
                    <div className="text-xs text-slate-500">{asset.networkLabel}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {activeAsset && (
            <div className="pt-2 border-t border-slate-100 space-y-4">
              {isPlaceholderAddress && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  {t.addressNotConfiguredWarning}
                </div>
              )}

              <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-2xl bg-[#F7F8FA] border border-slate-200/70">
                <QrCodeBox value={activeAsset.depositAddress} size={136} />
                <div className="flex-1 min-w-0 w-full space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-500">
                      {t.officialDepositAddress} · {activeAsset.network}
                    </span>
                  </div>
                  <div
                    dir="ltr"
                    className="p-3 rounded-xl bg-white border border-slate-200/80 font-mono-tabular text-xs text-[#17191F] break-all select-all"
                  >
                    {activeAsset.depositAddress}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-xs text-slate-500 space-x-3 rtl:space-x-reverse">
                      <span>
                        {t.minimumDeposit}:{' '}
                        <strong className="text-[#17191F] font-mono-tabular">
                          {activeAsset.minDeposit} {activeAsset.symbol}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        {t.requiredConfirmations}:{' '}
                        <strong className="text-[#17191F] font-mono-tabular">
                          {activeAsset.requiredConfirmations}
                        </strong>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="min-h-[40px] px-4 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-[#17191F] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#16A36A]" />
                          {t.copied}
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          {t.copyAddress}
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#17191F]">
                  <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
                  {t.depositInstructionsTitle}
                </div>
                <ul className="text-xs text-slate-600 space-y-1.5 list-disc ps-4 leading-relaxed">
                  <li>{t.depositInstruction1}</li>
                  <li>{t.depositInstruction2}</li>
                  <li>{t.depositInstruction3}</li>
                </ul>
              </div>
            </div>
          )}
        </section>

        {/* Right: Transaction ID Submission Form */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
          <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.submitDepositBtn}</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t.txHashLabel}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={txHash}
                  onChange={(e) => setTxHash(e.target.value)}
                  placeholder={t.txHashPlaceholder}
                  className="flex-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white transition-colors"
                />
                <button
                  type="button"
                  onClick={handlePasteTx}
                  aria-label="Paste TxHash"
                  className="min-h-[44px] px-3 rounded-xl bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200 text-slate-600 inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <ClipboardPaste className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t.depositAmountLabel} ({activeAsset?.symbol ?? 'USDT'})
              </label>
              <input
                type="number"
                step="0.01"
                min={activeAsset?.minDeposit ?? '1'}
                dir="ltr"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={activeAsset ? `Min ${activeAsset.minDeposit} (optional)` : 'Optional'}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-sm font-mono-tabular text-[#17191F] focus:outline-none focus:border-[#16A36A] focus:bg-white transition-colors"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/80 space-y-2">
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
              disabled={submitting}
              className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-[#16A36A] hover:bg-[#138A59] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              {submitting ? t.submitting : t.submitDepositBtn}
            </button>
          </form>
        </section>
      </div>

      {/* Deposit History */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.depositHistoryTitle}</h2>
        {deposits.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">{t.noActivityYet}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {deposits.map((dep) => (
              <div
                key={dep.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#17191F]">
                    {dep.assetSymbol} · {dep.network}
                  </div>
                  <div className="text-xs text-slate-500 font-mono-tabular truncate mt-0.5">
                    {shortenHash(dep.txHash, 10, 8)} · {formatDateTime(dep.createdAt, lang)}
                  </div>
                  {dep.verificationNotes && (
                    <div className="text-xs text-slate-500 mt-1">{dep.verificationNotes}</div>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                  {dep.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => handleRecheck(dep.id)}
                      disabled={recheckingId === dep.id}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200 text-xs font-medium text-[#17191F] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${recheckingId === dep.id ? 'animate-spin' : ''}`}
                      />
                      {t.recheckChain}
                    </button>
                  )}

                  <div className="text-end">
                    <div className="text-sm font-semibold text-[#17191F] font-mono-tabular">
                      {formatUsd(dep.verifiedAmount ?? dep.submittedAmount, lang)}
                    </div>
                    <div className={`text-xs font-semibold ${getStatusTextClass(dep.status)}`}>
                      {getStatusLabel(dep.status, t)}
                      {dep.confirmations > 0 ? ` (${dep.confirmations})` : ''}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
