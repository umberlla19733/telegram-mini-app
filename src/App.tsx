import { useCallback, useEffect, useMemo, useState } from 'react';
import WebApp from '@twa-dev/sdk';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Globe,
  Home,
  User,
} from 'lucide-react';
import { AdminView } from './components/AdminView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DepositView } from './components/DepositView.tsx';
import { PerformanceView } from './components/PerformanceView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { WithdrawView } from './components/WithdrawView.tsx';
import { LANGUAGE_OPTIONS, translations } from './i18n/translations.ts';
import {
  auth,
  authFetch,
  getTelegramSessionToken,
  logOut,
  setTelegramSessionToken,
  signInWithGoogle,
} from './lib/firebase.ts';
import type {
  ComplianceLicense,
  ExchangeConfig,
  KycSubmission,
  Language,
  NavTab,
  PortfolioPayload,
  PublicActivityItem,
  ReferralData,
  SupportTicket,
  SupportedAsset,
} from './types/app.ts';

const VALID_LANGUAGES = new Set<Language>(['en', 'fa', 'ar', 'hi', 'hy']);

function getInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem('um_lang') as Language | null;
    if (saved && VALID_LANGUAGES.has(saved)) return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

export default function App() {
  const [lang, setLang] = useState<Language>(getInitialLanguage);
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [showAdmin, setShowAdmin] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Live backend state
  const [livePortfolio, setLivePortfolio] = useState<PortfolioPayload | null>(null);
  const [liveReferral, setLiveReferral] = useState<ReferralData | null>(null);
  const [liveAssets, setLiveAssets] = useState<SupportedAsset[]>([]);
  const [liveExchangeConfig, setLiveExchangeConfig] = useState<ExchangeConfig>({
    enabled: true,
    rateIrr: 685000,
    feePct: 0.01,
    amdEnabled: true,
    rateAmd: 395,
    amdFeePct: 0.01,
    firstDepositBonusEnabled: true,
    firstDepositBonusMin: 300,
    firstDepositBonusAmount: 200,
  });
  const [liveComplianceLicenses, setLiveComplianceLicenses] = useState<ComplianceLicense[]>([]);
  const [liveKyc, setLiveKyc] = useState<KycSubmission | null>(null);
  const [liveTickets, setLiveTickets] = useState<SupportTicket[]>([]);
  const [liveActivity, setLiveActivity] = useState<PublicActivityItem[]>([]);
  const [loadingPortfolio, setLoadingPortfolio] = useState(false);

  const t = translations[lang];

  // Apply RTL/LTR (Persian & Arabic) and persist language preference
  useEffect(() => {
    document.documentElement.dir = lang === 'fa' || lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('um_lang', lang);
    } catch {
      // Ignore storage access errors
    }
  }, [lang]);

  const loadLiveData = useCallback(async () => {
    setLoadingPortfolio(true);
    try {
      const [portRes, refRes, assetsRes, exCfgRes, compRes, kycRes, ticketsRes, actRes] =
        await Promise.all([
          authFetch('/api/portfolio'),
          authFetch('/api/referrals'),
          fetch('/api/assets'),
          fetch('/api/exchange/config'),
          fetch('/api/compliance'),
          authFetch('/api/kyc'),
          authFetch('/api/support/tickets'),
          fetch('/api/activity/feed'),
        ]);

      if (portRes.ok) {
        const p = (await portRes.json()) as PortfolioPayload;
        setLivePortfolio(p);
      }
      if (refRes.ok) {
        const r = (await refRes.json()) as ReferralData;
        setLiveReferral(r);
      }
      if (assetsRes.ok) {
        const a = (await assetsRes.json()) as { assets: SupportedAsset[] };
        setLiveAssets(a.assets);
      }
      if (exCfgRes.ok) {
        const cfg = (await exCfgRes.json()) as ExchangeConfig;
        setLiveExchangeConfig(cfg);
      }
      if (compRes.ok) {
        const comp = (await compRes.json()) as { licenses: ComplianceLicense[] };
        setLiveComplianceLicenses(comp.licenses);
      }
      if (kycRes.ok) {
        const k = (await kycRes.json()) as { submission: KycSubmission | null };
        setLiveKyc(k.submission);
      }
      if (ticketsRes.ok) {
        const tk = (await ticketsRes.json()) as { tickets: SupportTicket[] };
        setLiveTickets(tk.tickets);
      }
      if (actRes.ok) {
        const act = (await actRes.json()) as { items: PublicActivityItem[] };
        setLiveActivity(act.items ?? []);
      }
    } catch (err) {
      console.error('Failed to load live portfolio:', err);
    } finally {
      setLoadingPortfolio(false);
    }
  }, []);

  // Initialize Telegram Mini App SDK & authenticate
  useEffect(() => {
    try {
      WebApp.ready();
      WebApp.expand();
      if (typeof WebApp.setHeaderColor === 'function') {
        WebApp.setHeaderColor('#FFFFFF');
      }
      if (typeof WebApp.setBackgroundColor === 'function') {
        WebApp.setBackgroundColor('#FFFFFF');
      }
    } catch {
      // Running in standard browser outside Telegram
    }

    const urlParams = new URLSearchParams(window.location.search);
    const refCode = urlParams.get('ref') || undefined;
    if (refCode && refCode.trim()) {
      try {
        localStorage.setItem('um_ref', refCode.trim().toUpperCase());
      } catch {
        // Ignore storage errors
      }
    }

    const tgInitData =
      typeof window !== 'undefined' &&
      (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp
        ?.initData;

    if (tgInitData && tgInitData.length > 0) {
      fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: tgInitData, referralCode: refCode }),
      })
        .then(async (res) => {
          if (!res.ok) {
            const err = (await res.json()) as { error?: string };
            throw new Error(err.error || 'Telegram verification failed');
          }
          return (await res.json()) as { token: string };
        })
        .then(async ({ token }) => {
          setTelegramSessionToken(token);
          setIsAuthenticated(true);
          setAuthReady(true);
          await loadLiveData();
        })
        .catch((err) => {
          setAuthNotice(err instanceof Error ? err.message : t.telegramPendingConfig);
          setAuthReady(true);
        });
      return;
    }

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        setIsAuthenticated(true);
        setAuthReady(true);
        await loadLiveData();
      } else {
        const hasTgToken = Boolean(getTelegramSessionToken());
        setIsAuthenticated(hasTgToken);
        setAuthReady(true);
        if (hasTgToken) {
          await loadLiveData();
        }
      }
    });

    return () => unsub();
  }, [loadLiveData, t.telegramPendingConfig]);

  // Auto-poll while KYC auto-approval (5-10 min) or blockchain deposit confirmations are pending
  useEffect(() => {
    const hasPendingKyc = liveKyc?.status === 'pending';
    const hasPendingDeposits = Boolean(livePortfolio?.deposits.some((d) => d.status === 'pending'));
    if (!isAuthenticated || (!hasPendingKyc && !hasPendingDeposits)) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadLiveData();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [isAuthenticated, liveKyc?.status, livePortfolio?.deposits, loadLiveData]);

  const handleLanguageChange = async (nextLang: Language) => {
    setLang(nextLang);
    if (isAuthenticated) {
      try {
        await authFetch('/api/user/preferences', {
          method: 'PATCH',
          body: JSON.stringify({ language: nextLang }),
        });
      } catch {
        // Non-blocking
      }
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  };

  const handleSignOut = async () => {
    setShowAdmin(false);
    await logOut();
    setIsAuthenticated(false);
    setLivePortfolio(null);
    setLiveReferral(null);
    setLiveKyc(null);
    setLiveTickets([]);
  };

  const handleSubmitDeposit = async (payload: {
    assetSymbol: string;
    network: string;
    txHash: string;
    submittedAmount?: string;
  }) => {
    const res = await authFetch('/api/deposits', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Deposit submission failed');
    }
    await loadLiveData();
  };

  const handleRecheckDeposit = async (depositId: number) => {
    await authFetch(`/api/deposits/${depositId}/recheck`, { method: 'POST' });
    await loadLiveData();
  };

  const handleSubmitWithdrawal = async (payload: {
    assetSymbol: string;
    network: string;
    destinationAddress: string;
    amount: string;
  }) => {
    const res = await authFetch('/api/withdrawals', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Withdrawal request failed');
    }
    await loadLiveData();
  };

  const handleSubmitRialExchange = async (payload: {
    targetCurrency: 'IRR' | 'AMD';
    fromAsset: string;
    usdAmount: string;
    destinationSheba: string;
    bankHolderName: string;
  }) => {
    const res = await authFetch('/api/exchange/fiat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Fiat exchange request failed');
    }
    await loadLiveData();
  };

  const handleClaimReferral = async () => {
    const res = await authFetch('/api/referrals/claim', { method: 'POST' });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to submit referral claim');
    }
    await loadLiveData();
  };

  const handleSubmitKyc = async (payload: {
    documentType: 'national_id' | 'passport';
    fullLegalName: string;
    documentNumber: string;
    nationality: string;
    dateOfBirth: string;
    frontImageData: string;
  }) => {
    const res = await authFetch('/api/kyc', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'KYC submission failed');
    }
    await loadLiveData();
  };

  const handleCreateTicket = async (payload: {
    subject: string;
    category: string;
    message: string;
  }) => {
    const res = await authFetch('/api/support/tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to create support ticket');
    }
    await loadLiveData();
  };

  const handleReplyTicket = async (ticketId: number, message: string) => {
    const res = await authFetch(`/api/support/tickets/${ticketId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to send reply');
    }
    await loadLiveData();
  };

  const navItems: Array<{ id: NavTab; label: string; icon: typeof Home }> = useMemo(
    () => [
      { id: 'home', label: t.navHome, icon: Home },
      { id: 'deposit', label: t.navDeposit, icon: ArrowDownLeft },
      { id: 'performance', label: t.navPerformance, icon: BarChart3 },
      { id: 'withdraw', label: t.navWithdraw, icon: ArrowUpRight },
      { id: 'profile', label: t.navProfile, icon: User },
    ],
    [t],
  );

  const languageSelect = (
    <div className="relative inline-flex items-center">
      <Globe className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 pointer-events-none" />
      <select
        aria-label={t.languagePreference}
        value={lang}
        onChange={(e) => handleLanguageChange(e.target.value as Language)}
        className="min-h-[38px] ps-8 pe-2.5 py-1.5 rounded-xl bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200/80 text-xs font-semibold text-[#17191F] cursor-pointer focus:outline-none"
      >
        {LANGUAGE_OPTIONS.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.nativeLabel}
          </option>
        ))}
      </select>
    </div>
  );

  // Unauthenticated Welcome / Gate Screen
  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="text-sm text-slate-500">{t.brandName}...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex flex-col">
        <header className="bg-white border-b border-slate-200/80 px-6 py-4 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-[#17191F] whitespace-nowrap shrink-0">
            {t.brandName}
          </span>
          <div className="hidden md:block text-xs text-slate-500 whitespace-nowrap">
            {t.tagline}
          </div>
          {languageSelect}
        </header>

        <main className="flex-1 flex items-center justify-center p-5">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-slate-200/80 shadow-[0_8px_30px_rgba(16,24,40,0.05)] p-7 sm:p-9 space-y-6">
            <div>
              <p className="text-xs font-semibold text-[#16A36A]">{t.tagline}</p>
              <h1 className="mt-2 text-2xl sm:text-3xl font-bold text-[#17191F] text-balance">
                {t.connectTelegramTitle}
              </h1>
              <p className="mt-2.5 text-sm text-slate-600 leading-relaxed">
                {t.connectTelegramSubtitle}
              </p>
            </div>

            {authNotice && (
              <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-slate-600">
                {authNotice}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {t.signInGoogle}
              </button>
            </div>

            <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
              {t.riskDisclosureBody}
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] pb-24 md:pb-10">
      {/* 3-Zone Clean Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element Brand wordmark */}
          <button
            type="button"
            onClick={() => {
              setShowAdmin(false);
              setActiveTab('home');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-[#17191F] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t.brandName}
          </button>

          {/* Zone 2: Desktop concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navItems.map((item) => {
              const isCurrent = !showAdmin && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setShowAdmin(false);
                    setActiveTab(item.id);
                  }}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    isCurrent
                      ? 'text-[#16A36A] border-[#16A36A] font-semibold'
                      : 'text-slate-600 border-transparent hover:text-[#17191F]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language & Session Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            {languageSelect}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 space-y-5">
        {loadingPortfolio && !livePortfolio ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-10 text-center text-sm text-slate-500">
            Loading portfolio ledger...
          </div>
        ) : livePortfolio ? (
          showAdmin ? (
            <AdminView
              lang={lang}
              onClose={() => setShowAdmin(false)}
              onRefreshMain={loadLiveData}
            />
          ) : (
            <>
              {activeTab === 'home' && (
                <DashboardView
                  portfolio={livePortfolio}
                  liveActivity={liveActivity}
                  lang={lang}
                  onNavigate={setActiveTab}
                />
              )}
              {activeTab === 'deposit' && (
                <DepositView
                  assets={liveAssets}
                  deposits={livePortfolio.deposits}
                  welcomeBonusEnabled={
                    liveExchangeConfig.firstDepositBonusEnabled ??
                    livePortfolio.summary.welcomeBonusEnabled ??
                    true
                  }
                  welcomeBonusMin={
                    liveExchangeConfig.firstDepositBonusMin ??
                    livePortfolio.summary.welcomeBonusMin ??
                    300
                  }
                  welcomeBonusAmount={
                    liveExchangeConfig.firstDepositBonusAmount ??
                    livePortfolio.summary.welcomeBonusAmount ??
                    200
                  }
                  welcomeBonusCredits={livePortfolio.summary.welcomeBonusCredits ?? 0}
                  lang={lang}
                  onSubmitDeposit={handleSubmitDeposit}
                  onRecheckDeposit={handleRecheckDeposit}
                />
              )}
              {activeTab === 'performance' && (
                <PerformanceView portfolio={livePortfolio} lang={lang} />
              )}
              {activeTab === 'withdraw' && (
                <WithdrawView
                  assets={liveAssets}
                  withdrawals={livePortfolio.withdrawals}
                  exchangeOrders={livePortfolio.exchangeOrders ?? []}
                  exchangeConfig={liveExchangeConfig}
                  availableBalance={livePortfolio.summary.availableBalance}
                  lockedBalance={livePortfolio.summary.lockedBalance ?? 0}
                  nextUnlockAt={livePortfolio.summary.nextUnlockAt ?? null}
                  lang={lang}
                  onSubmitWithdrawal={handleSubmitWithdrawal}
                  onSubmitRialExchange={handleSubmitRialExchange}
                />
              )}
              {activeTab === 'profile' && (
                <ProfileView
                  portfolio={livePortfolio}
                  referral={liveReferral}
                  kycSubmission={liveKyc}
                  supportTickets={liveTickets}
                  complianceLicenses={liveComplianceLicenses}
                  lang={lang}
                  onChangeLang={handleLanguageChange}
                  onSubmitKyc={handleSubmitKyc}
                  onClaimReferral={handleClaimReferral}
                  onCreateTicket={handleCreateTicket}
                  onReplyTicket={handleReplyTicket}
                  onOpenAdmin={() => setShowAdmin(true)}
                  onSignOut={handleSignOut}
                />
              )}
            </>
          )
        ) : null}
      </main>

      {/* Mobile Bottom Navigation Bar (5 Tabs, Compact 64px Height) */}
      <nav
        aria-label="Primary Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isCurrent = !showAdmin && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setShowAdmin(false);
                  setActiveTab(item.id);
                }}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 cursor-pointer ${
                  isCurrent ? 'text-[#16A36A]' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={isCurrent ? 2.25 : 1.75} />
                <span className="text-[10px] font-semibold tracking-tight leading-none">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
