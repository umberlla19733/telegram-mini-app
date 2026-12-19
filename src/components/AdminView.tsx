import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Download, RefreshCw, Search, Trash2 } from 'lucide-react';
import { translations } from '../i18n/translations.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  formatDateTime,
  formatIrr,
  formatSignedUsd,
  formatUsd,
  getStatusLabel,
  getStatusTextClass,
  shortenHash,
} from '../lib/format.ts';
import type {
  AdminOverview,
  AdminUserRow,
  AuditLogEntry,
  ComplianceLicense,
  DepositRecord,
  ExchangeOrder,
  KycSubmission,
  Language,
  ReferralClaim,
  SupportTicket,
  SupportedAsset,
  WithdrawalRecord,
} from '../types/app.ts';

type AdminTab =
  | 'overview'
  | 'users'
  | 'deposits'
  | 'withdrawals'
  | 'rial'
  | 'referral'
  | 'kyc'
  | 'support'
  | 'profits'
  | 'assets'
  | 'compliance'
  | 'audit';

interface AdminViewProps {
  lang: Language;
  onClose: () => void;
  onRefreshMain: () => Promise<void>;
}

const EMPTY_OVERVIEW: AdminOverview = {
  totalUsers: 0,
  activeInvestors: 0,
  totalVerifiedDeposits: 0,
  totalCompletedWithdrawals: 0,
  totalRealizedProfit: 0,
  pendingDepositsCount: 0,
  pendingWithdrawalsCount: 0,
  configuredAssetsCount: 0,
};

const SAFE_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

export function AdminView({ lang, onClose, onRefreshMain }: AdminViewProps) {
  const t = translations[lang];
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [overview, setOverview] = useState<AdminOverview>(EMPTY_OVERVIEW);
  const [usersList, setUsersList] = useState<AdminUserRow[]>([]);
  const [depositsList, setDepositsList] = useState<DepositRecord[]>([]);
  const [withdrawalsList, setWithdrawalsList] = useState<WithdrawalRecord[]>([]);
  const [exchangeList, setExchangeList] = useState<ExchangeOrder[]>([]);
  const [referralClaimsList, setReferralClaimsList] = useState<ReferralClaim[]>([]);
  const [kycList, setKycList] = useState<KycSubmission[]>([]);
  const [ticketsList, setTicketsList] = useState<SupportTicket[]>([]);
  const [licensesList, setLicensesList] = useState<ComplianceLicense[]>([]);
  const [assetsList, setAssetsList] = useState<SupportedAsset[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [payoutHashes, setPayoutHashes] = useState<Record<number, string>>({});
  const [rialRefs, setRialRefs] = useState<Record<number, string>>({});
  const [claimNotes, setClaimNotes] = useState<Record<number, string>>({});
  const [kycNotes, setKycNotes] = useState<Record<number, string>>({});
  const [supportReplies, setSupportReplies] = useState<Record<number, string>>({});

  // Profit accounting form state
  const [profitUserId, setProfitUserId] = useState<string>('');
  const [profitDate, setProfitDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [profitType, setProfitType] = useState<'realized' | 'unrealized'>('realized');
  const [profitAmount, setProfitAmount] = useState<string>('');
  const [profitNote, setProfitNote] = useState<string>('');

  // Platform settings state
  const [refEnabled, setRefEnabled] = useState(true);
  const [refRate, setRefRate] = useState('0.05');
  const [refSignupBonus, setRefSignupBonus] = useState('5');
  const [refWithdrawMin, setRefWithdrawMin] = useState('100');
  const [irrEnabled, setIrrEnabled] = useState(true);
  const [irrRate, setIrrRate] = useState('685000');
  const [irrFeePct, setIrrFeePct] = useState('0.01');
  const [amdEnabled, setAmdEnabled] = useState(true);
  const [amdRate, setAmdRate] = useState('395');
  const [amdFeePct, setAmdFeePct] = useState('0.01');
  const [bonusEnabled, setBonusEnabled] = useState(true);
  const [bonusMin, setBonusMin] = useState('300');
  const [bonusAmount, setBonusAmount] = useState('200');

  // Compliance license registration form
  const [licTitle, setLicTitle] = useState('');
  const [licIssuer, setLicIssuer] = useState('');
  const [licNumber, setLicNumber] = useState('');
  const [licJurisdiction, setLicJurisdiction] = useState('');
  const [licUrl, setLicUrl] = useState('');
  const [licIssuedDate, setLicIssuedDate] = useState('');

  // Editable asset map
  const [assetEdits, setAssetEdits] = useState<Record<number, Partial<SupportedAsset>>>({});

  const loadAdminData = useCallback(
    async (q = '') => {
      setLoading(true);
      try {
        const [ovRes, uRes, dRes, wRes, rRes, rcRes, kRes, tkRes, cRes, aRes, sRes, lRes] =
          await Promise.all([
            authFetch('/api/admin/overview'),
            authFetch(`/api/admin/users?q=${encodeURIComponent(q)}`),
            authFetch('/api/admin/deposits'),
            authFetch('/api/admin/withdrawals'),
            authFetch('/api/admin/exchange-orders'),
            authFetch('/api/admin/referral-claims'),
            authFetch('/api/admin/kyc'),
            authFetch('/api/admin/support/tickets'),
            authFetch('/api/admin/compliance'),
            authFetch('/api/admin/assets'),
            authFetch('/api/admin/settings'),
            authFetch('/api/admin/audit-logs'),
          ]);

        if (ovRes.ok) {
          const ov = (await ovRes.json()) as { analytics: AdminOverview };
          setOverview(ov.analytics);
        }
        if (uRes.ok) {
          const u = (await uRes.json()) as { users: AdminUserRow[] };
          setUsersList(u.users);
          if (!profitUserId && u.users.length > 0) {
            setProfitUserId(String(u.users[0].id));
          }
        }
        if (dRes.ok) {
          const d = (await dRes.json()) as { deposits: DepositRecord[] };
          setDepositsList(d.deposits);
        }
        if (wRes.ok) {
          const w = (await wRes.json()) as { withdrawals: WithdrawalRecord[] };
          setWithdrawalsList(w.withdrawals);
        }
        if (rRes.ok) {
          const r = (await rRes.json()) as { orders: ExchangeOrder[] };
          setExchangeList(r.orders);
        }
        if (rcRes.ok) {
          const rc = (await rcRes.json()) as { claims: ReferralClaim[] };
          setReferralClaimsList(rc.claims);
        }
        if (kRes.ok) {
          const k = (await kRes.json()) as { submissions: KycSubmission[] };
          setKycList(k.submissions);
        }
        if (tkRes.ok) {
          const tk = (await tkRes.json()) as { tickets: SupportTicket[] };
          setTicketsList(tk.tickets);
        }
        if (cRes.ok) {
          const c = (await cRes.json()) as { licenses: ComplianceLicense[] };
          setLicensesList(c.licenses);
        }
        if (aRes.ok) {
          const a = (await aRes.json()) as { assets: SupportedAsset[] };
          setAssetsList(a.assets);
        }
        if (sRes.ok) {
          const s = (await sRes.json()) as { settings: Record<string, string> };
          setRefEnabled(s.settings['referral_enabled'] === 'true');
          setRefRate(s.settings['referral_commission_rate'] ?? '0.05');
          setRefSignupBonus(s.settings['referral_signup_bonus'] ?? '5');
          setRefWithdrawMin(s.settings['referral_withdraw_min'] ?? '100');
          setIrrEnabled(s.settings['irr_exchange_enabled'] !== 'false');
          setIrrRate(s.settings['irr_exchange_rate'] ?? '685000');
          setIrrFeePct(s.settings['irr_exchange_fee_pct'] ?? '0.01');
          setAmdEnabled(s.settings['amd_exchange_enabled'] !== 'false');
          setAmdRate(s.settings['amd_exchange_rate'] ?? '395');
          setAmdFeePct(s.settings['amd_exchange_fee_pct'] ?? '0.01');
          setBonusEnabled(s.settings['first_deposit_bonus_enabled'] !== 'false');
          setBonusMin(s.settings['first_deposit_bonus_min'] ?? '300');
          setBonusAmount(s.settings['first_deposit_bonus_amount'] ?? '200');
        }
        if (lRes.ok) {
          const l = (await lRes.json()) as { logs: AuditLogEntry[] };
          setAuditLogs(l.logs);
        }
      } finally {
        setLoading(false);
      }
    },
    [profitUserId],
  );

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  const handleDepositAction = async (
    id: number,
    action: 'onchain_check' | 'confirm' | 'reject',
  ) => {
    setNotice(null);
    const res = await authFetch(`/api/admin/deposits/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as { error?: string; chainVerification?: { reason?: string } };
    if (!res.ok) {
      setNotice(data.error || 'Verification failed');
    } else {
      setNotice(data.chainVerification?.reason || `Deposit #${id} updated (${action}).`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleWithdrawalAction = async (
    id: number,
    status: 'processing' | 'completed' | 'rejected',
  ) => {
    setNotice(null);
    const res = await authFetch(`/api/admin/withdrawals/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, txHash: payoutHashes[id] || undefined }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Review failed');
    } else {
      setNotice(`Withdrawal #${id} marked ${status}.`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleRialAction = async (
    id: number,
    status: 'processing' | 'completed' | 'rejected',
  ) => {
    setNotice(null);
    const res = await authFetch(`/api/admin/exchange-orders/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, settlementRef: rialRefs[id] || undefined }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to update Rial order');
    } else {
      setNotice(`Rial order #${id} marked ${status}.`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleKycAction = async (id: number, status: 'verified' | 'rejected') => {
    setNotice(null);
    const res = await authFetch(`/api/admin/kyc/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, reviewerNotes: kycNotes[id] || undefined }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to review KYC submission');
    } else {
      setNotice(`KYC #${id} marked ${status}.`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleReferralClaimAction = async (id: number, status: 'approved' | 'rejected') => {
    setNotice(null);
    const res = await authFetch(`/api/admin/referral-claims/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ status, adminNotes: claimNotes[id] || undefined }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to review referral claim');
    } else {
      setNotice(`Referral claim #${id} marked ${status}.`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleTicketReply = async (id: number, status: 'answered' | 'closed') => {
    setNotice(null);
    const res = await authFetch(`/api/admin/support/tickets/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ message: supportReplies[id] || '', status }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to update ticket');
    } else {
      setSupportReplies((prev) => ({ ...prev, [id]: '' }));
      setNotice(`Ticket #${id} updated (${status}).`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handlePostProfit = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await authFetch('/api/admin/profit-entries', {
      method: 'POST',
      body: JSON.stringify({
        userId: Number(profitUserId),
        entryDate: profitDate,
        entryType: profitType,
        profitAmount: Number(profitAmount),
        strategyNote: profitNote,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to record profit entry');
    } else {
      setProfitAmount('');
      setProfitNote('');
      setNotice('Verified profit entry posted to ledger.');
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleSaveAsset = async (asset: SupportedAsset) => {
    const patch = assetEdits[asset.id] ?? {};
    const res = await authFetch(`/api/admin/assets/${asset.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        depositAddress: patch.depositAddress ?? asset.depositAddress,
        minDeposit: patch.minDeposit ?? asset.minDeposit,
        withdrawalFee: patch.withdrawalFee ?? asset.withdrawalFee,
        minWithdrawal: patch.minWithdrawal ?? asset.minWithdrawal,
        isActive: patch.isActive ?? asset.isActive,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to save asset');
    } else {
      setNotice(`Saved configuration for ${asset.symbol} (${asset.network}).`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify({
        referralEnabled: refEnabled,
        referralCommissionRate: Number(refRate),
        referralSignupBonus: Number(refSignupBonus),
        referralWithdrawMin: Number(refWithdrawMin),
        irrExchangeEnabled: irrEnabled,
        irrExchangeRate: Number(irrRate),
        irrExchangeFeePct: Number(irrFeePct),
        amdExchangeEnabled: amdEnabled,
        amdExchangeRate: Number(amdRate),
        amdExchangeFeePct: Number(amdFeePct),
        firstDepositBonusEnabled: bonusEnabled,
        firstDepositBonusMin: Number(bonusMin),
        firstDepositBonusAmount: Number(bonusAmount),
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to save settings');
    } else {
      setNotice('Platform, referral & IRR/AMD exchange settings saved and audited.');
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleAddLicense = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const res = await authFetch('/api/admin/compliance', {
      method: 'POST',
      body: JSON.stringify({
        title: licTitle.trim(),
        issuer: licIssuer.trim(),
        licenseNumber: licNumber.trim(),
        jurisdiction: licJurisdiction.trim(),
        verificationUrl: licUrl.trim() || undefined,
        issuedDate: licIssuedDate.trim() || undefined,
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice(data.error || 'Failed to add license');
    } else {
      setLicTitle('');
      setLicIssuer('');
      setLicNumber('');
      setLicJurisdiction('');
      setLicUrl('');
      setLicIssuedDate('');
      setNotice('Verified license record added to compliance registry.');
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleDeleteLicense = async (id: number) => {
    const res = await authFetch(`/api/admin/compliance/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setNotice(`Compliance record #${id} removed.`);
      await loadAdminData(searchQuery);
      await onRefreshMain();
    }
  };

  const handleExportCsv = async () => {
    const res = await authFetch('/api/admin/export/transactions');
    if (!res.ok) {
      setNotice('Failed to export CSV');
      return;
    }
    const csv = await res.text();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'um-exchange-transactions-report.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'overview', label: t.adminOverviewTab },
    { id: 'users', label: t.adminUsersTab },
    { id: 'deposits', label: t.adminDepositsTab },
    { id: 'withdrawals', label: t.adminWithdrawalsTab },
    { id: 'rial', label: t.adminRialTab },
    { id: 'referral', label: t.adminReferralTab },
    { id: 'kyc', label: t.adminKycTab },
    { id: 'support', label: t.adminSupportTab },
    { id: 'profits', label: t.adminProfitsTab },
    { id: 'assets', label: t.adminAssetsTab },
    { id: 'compliance', label: t.adminComplianceTab },
    { id: 'audit', label: t.adminAuditTab },
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold text-[#2563EB] inline-flex items-center gap-1.5 mb-1.5 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t.backToApp}
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191F]">
            {t.adminTitle}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">{t.adminSubtitle}</p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => loadAdminData(searchQuery)}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-semibold text-[#17191F] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {t.exportCsv}
          </button>
        </div>
      </header>

      {notice && (
        <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]">
          {notice}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === item.id
                ? 'bg-[#17191F] text-white'
                : 'bg-[#F7F8FA] text-slate-600 hover:text-[#17191F] border border-slate-200/70'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Overview */}
      {tab === 'overview' && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
            <div className="text-xs text-slate-500">{t.totalUsersMetric}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#17191F]">
              {overview.totalUsers}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
            <div className="text-xs text-slate-500">{t.activeInvestorsMetric}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#16A36A]">
              {overview.activeInvestors}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
            <div className="text-xs text-slate-500">{t.verifiedDepositsMetric}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#17191F]">
              {formatUsd(overview.totalVerifiedDeposits, lang)}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
            <div className="text-xs text-slate-500">{t.completedWithdrawalsMetric}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#17191F]">
              {formatUsd(overview.totalCompletedWithdrawals, lang)}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 col-span-2">
            <div className="text-xs text-slate-500">{t.cumulativeRealized}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#16A36A]">
              {formatSignedUsd(overview.totalRealizedProfit, lang)}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 col-span-2">
            <div className="text-xs text-slate-500">{t.pendingReviewsMetric}</div>
            <div className="mt-2 text-2xl font-bold font-mono-tabular text-[#2563EB]">
              {overview.pendingDepositsCount} / {overview.pendingWithdrawalsCount}
            </div>
          </div>
        </section>
      )}

      {/* Users */}
      {tab === 'users' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute top-3 start-3.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadAdminData(searchQuery)}
                placeholder={t.searchUsersPlaceholder}
                className="w-full min-h-[42px] ps-10 pe-4 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
              />
            </div>
            <button
              type="button"
              onClick={() => loadAdminData(searchQuery)}
              className="min-h-[42px] px-4 rounded-xl bg-[#17191F] text-white text-xs font-semibold cursor-pointer"
            >
              Search
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-2 text-start">User / Telegram ID</th>
                  <th className="py-2.5 px-2 text-start">KYC / Role</th>
                  <th className="py-2.5 px-2 text-end">Deposits</th>
                  <th className="py-2.5 px-2 text-end">Realized P&L</th>
                  <th className="py-2.5 px-2 text-end">Portfolio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersList.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 px-2">
                      <div className="font-semibold text-[#17191F]">
                        {u.username ? `@${u.username}` : u.email || u.fullName || `#${u.id}`}
                      </div>
                      <div className="text-slate-500 font-mono-tabular">
                        TG: {u.telegramId || '—'} · {u.referralCode}
                      </div>
                    </td>
                    <td className="py-3 px-2 font-medium text-slate-600">
                      {getStatusLabel(u.kycStatus || 'unverified', t)} · {u.role}
                    </td>
                    <td className="py-3 px-2 text-end font-mono-tabular">
                      {formatUsd(u.portfolio.totalDeposits, lang)}
                    </td>
                    <td className="py-3 px-2 text-end font-mono-tabular text-[#16A36A]">
                      {formatSignedUsd(u.portfolio.realizedProfit, lang)}
                    </td>
                    <td className="py-3 px-2 text-end font-mono-tabular font-semibold text-[#17191F]">
                      {formatUsd(u.portfolio.totalPortfolioValue, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Deposits */}
      {tab === 'deposits' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 divide-y divide-slate-100">
          {depositsList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
          ) : (
            depositsList.map((dep) => (
              <div
                key={dep.id}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#17191F]">
                    #{dep.id} · {dep.assetSymbol} ({dep.network}) ·{' '}
                    <span className="font-mono-tabular">
                      {formatUsd(dep.verifiedAmount ?? dep.submittedAmount, lang)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono-tabular break-all">
                    Tx: {dep.txHash}
                  </div>
                  <div className="text-xs text-slate-500">
                    User: {dep.userTelegramId || dep.userUsername || dep.userEmail || `#${dep.userId}`} ·{' '}
                    <span className={`font-semibold ${getStatusTextClass(dep.status)}`}>
                      {getStatusLabel(dep.status, t)}
                    </span>
                    {dep.verificationNotes ? ` · ${dep.verificationNotes}` : ''}
                  </div>
                </div>

                {dep.status === 'pending' && (
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDepositAction(dep.id, 'onchain_check')}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.verifyOnChainBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDepositAction(dep.id, 'confirm')}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.confirmBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDepositAction(dep.id, 'reject')}
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.rejectBtn}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Withdrawals */}
      {tab === 'withdrawals' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 divide-y divide-slate-100">
          {withdrawalsList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
          ) : (
            withdrawalsList.map((wd) => (
              <div
                key={wd.id}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#17191F]">
                    #{wd.id} · {wd.assetSymbol} ({wd.network}) ·{' '}
                    <span className="font-mono-tabular">{formatUsd(wd.amount, lang)}</span> (Net:{' '}
                    {formatUsd(wd.netAmount, lang)})
                  </div>
                  <div className="text-xs text-slate-500 font-mono-tabular break-all">
                    To: {wd.destinationAddress}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDateTime(wd.createdAt, lang)} ·{' '}
                    <span className={`font-semibold ${getStatusTextClass(wd.status)}`}>
                      {getStatusLabel(wd.status, t)}
                    </span>
                  </div>
                </div>

                {(wd.status === 'pending' || wd.status === 'processing') && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      type="text"
                      dir="ltr"
                      value={payoutHashes[wd.id] ?? ''}
                      onChange={(e) =>
                        setPayoutHashes((prev) => ({ ...prev, [wd.id]: e.target.value }))
                      }
                      placeholder={t.payoutTxHashPlaceholder}
                      className="min-h-[38px] px-3 rounded-lg bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular w-48"
                    />
                    {wd.status === 'pending' && (
                      <button
                        type="button"
                        onClick={() => handleWithdrawalAction(wd.id, 'processing')}
                        className="min-h-[38px] px-3 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                      >
                        {t.markProcessingBtn}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleWithdrawalAction(wd.id, 'completed')}
                      className="min-h-[38px] px-3 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.markCompletedBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWithdrawalAction(wd.id, 'rejected')}
                      className="min-h-[38px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.rejectBtn}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* IRR / AMD Fiat Exchange Orders */}
      {tab === 'rial' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 divide-y divide-slate-100">
          {exchangeList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
          ) : (
            exchangeList.map((ord) => {
              const targetCur = ord.targetCurrency === 'AMD' ? 'AMD' : 'IRR';
              return (
                <div
                  key={ord.id}
                  className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-[#17191F]">
                      #{ord.id} · {ord.fromAsset} {formatUsd(ord.usdAmount, lang)} →{' '}
                      <span className="font-mono-tabular text-[#16A36A]">
                        {formatIrr(ord.netIrrAmount)} {targetCur}
                      </span>
                    </div>
                    <div dir="ltr" className="text-xs text-slate-500 font-mono-tabular break-all">
                      {ord.destinationSheba} · {ord.bankHolderName}
                    </div>
                    <div className="text-xs text-slate-500">
                      {ord.userTelegramId || ord.userUsername || ord.userEmail || `#${ord.userId}`} ·{' '}
                      <span className={`font-semibold ${getStatusTextClass(ord.status)}`}>
                        {getStatusLabel(ord.status, t)}
                      </span>
                      {ord.settlementRef ? ` · Ref: ${ord.settlementRef}` : ''}
                    </div>
                  </div>

                  {(ord.status === 'pending' || ord.status === 'processing') && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <input
                        type="text"
                        dir="ltr"
                        value={rialRefs[ord.id] ?? ''}
                        onChange={(e) =>
                          setRialRefs((prev) => ({ ...prev, [ord.id]: e.target.value }))
                        }
                        placeholder={targetCur === 'AMD' ? 'Bank / ArCa Ref #' : 'Paya / Satna Ref #'}
                        className="min-h-[38px] px-3 rounded-lg bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular w-44"
                      />
                      {ord.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleRialAction(ord.id, 'processing')}
                          className="min-h-[38px] px-3 rounded-lg bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
                        >
                          {t.markProcessingBtn}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRialAction(ord.id, 'completed')}
                        className="min-h-[38px] px-3 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                      >
                        {t.markCompletedBtn}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRialAction(ord.id, 'rejected')}
                        className="min-h-[38px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        {t.rejectBtn}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* Referral Bonus Claims ($100+ Approval Queue) */}
      {tab === 'referral' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 divide-y divide-slate-100">
          {referralClaimsList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.noReferralsYet}</p>
          ) : (
            referralClaimsList.map((cl) => (
              <div
                key={cl.id}
                className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-semibold text-[#17191F]">
                    Claim #{cl.id} ·{' '}
                    <span className="font-mono-tabular text-[#16A36A]">
                      {formatUsd(cl.amount, lang)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    User: {cl.userTelegramId || cl.userUsername || cl.userEmail || `#${cl.userId}`} ·{' '}
                    {formatDateTime(cl.createdAt, lang)} ·{' '}
                    <span className={`font-semibold ${getStatusTextClass(cl.status)}`}>
                      {getStatusLabel(cl.status, t)}
                    </span>
                    {cl.adminNotes ? ` · ${cl.adminNotes}` : ''}
                  </div>
                </div>

                {cl.status === 'pending' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      type="text"
                      value={claimNotes[cl.id] ?? ''}
                      onChange={(e) =>
                        setClaimNotes((prev) => ({ ...prev, [cl.id]: e.target.value }))
                      }
                      placeholder="Review note (optional)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#F7F8FA] border border-slate-200 text-xs w-48"
                    />
                    <button
                      type="button"
                      onClick={() => handleReferralClaimAction(cl.id, 'approved')}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.approveBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReferralClaimAction(cl.id, 'rejected')}
                      className="min-h-[38px] px-3.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.rejectBtn}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* KYC Verification Queue */}
      {tab === 'kyc' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 divide-y divide-slate-100">
          {kycList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.noActivityYet}</p>
          ) : (
            kycList.map((sub) => (
              <div key={sub.id} className="py-4 flex flex-col lg:flex-row gap-4 justify-between">
                <div className="flex flex-col sm:flex-row gap-4 min-w-0">
                  {SAFE_IMAGE_RE.test(sub.frontImageData) && (
                    <img
                      src={sub.frontImageData}
                      alt={`KYC #${sub.id}`}
                      className="h-28 w-44 rounded-xl border border-slate-200 object-cover shrink-0 bg-[#F7F8FA]"
                    />
                  )}
                  <div className="space-y-1 text-xs">
                    <div className="text-sm font-bold text-[#17191F]">
                      #{sub.id} · {sub.fullLegalName}
                    </div>
                    <div className="text-slate-600">
                      {sub.documentType === 'passport' ? t.kycPassport : t.kycNationalId} ·{' '}
                      <span className="font-mono-tabular">{sub.documentNumber}</span>
                    </div>
                    <div className="text-slate-500">
                      {sub.nationality} · DOB: {sub.dateOfBirth}
                    </div>
                    <div className="text-slate-500">
                      User: {sub.userTelegramId || sub.userUsername || sub.userEmail || `#${sub.userId}`} ·{' '}
                      <span className={`font-semibold ${getStatusTextClass(sub.status)}`}>
                        {getStatusLabel(sub.status, t)}
                      </span>
                    </div>
                  </div>
                </div>

                {sub.status === 'pending' && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <input
                      type="text"
                      value={kycNotes[sub.id] ?? ''}
                      onChange={(e) =>
                        setKycNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))
                      }
                      placeholder="Compliance notes (optional)"
                      className="min-h-[38px] px-3 rounded-lg bg-[#F7F8FA] border border-slate-200 text-xs w-52"
                    />
                    <button
                      type="button"
                      onClick={() => handleKycAction(sub.id, 'verified')}
                      className="min-h-[38px] px-3.5 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.confirmBtn}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleKycAction(sub.id, 'rejected')}
                      className="min-h-[38px] px-3.5 rounded-lg bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.rejectBtn}
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Admin Support Desk */}
      {tab === 'support' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
          {ticketsList.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t.supportEmpty}</p>
          ) : (
            ticketsList.map((tk) => (
              <div
                key={tk.id}
                className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-[#17191F]">
                      #{tk.id} · {tk.subject}
                    </div>
                    <div className="text-xs text-slate-500">
                      {tk.userTelegramId || tk.userUsername || tk.userEmail || `User #${tk.userId}`} ·{' '}
                      {tk.category} · {formatDateTime(tk.updatedAt, lang)}
                    </div>
                  </div>
                  <span className={`text-xs font-bold ${getStatusTextClass(tk.status)}`}>
                    {getStatusLabel(tk.status, t)}
                  </span>
                </div>

                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {tk.messages.map((m) => (
                    <div
                      key={m.id}
                      className={`p-3 rounded-lg text-xs ${
                        m.senderRole === 'admin'
                          ? 'bg-white border border-[#16A36A]/25'
                          : 'bg-white border border-slate-200/70'
                      }`}
                    >
                      <div className="text-[10px] font-semibold text-slate-400 mb-0.5">
                        {m.senderRole.toUpperCase()} · {formatDateTime(m.createdAt, lang)}
                      </div>
                      <div className="whitespace-pre-wrap text-[#17191F]">{m.message}</div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={supportReplies[tk.id] ?? ''}
                    onChange={(e) =>
                      setSupportReplies((prev) => ({ ...prev, [tk.id]: e.target.value }))
                    }
                    placeholder={t.supportReplyPlaceholder}
                    className="flex-1 min-h-[40px] px-3 rounded-lg bg-white border border-slate-200 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleTicketReply(tk.id, 'answered')}
                    className="min-h-[40px] px-4 rounded-lg bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t.supportReplyBtn}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTicketReply(tk.id, 'closed')}
                    className="min-h-[40px] px-4 rounded-lg bg-[#17191F] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t.statusClosed}
                  </button>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      {/* Verified Profit Accounting */}
      {tab === 'profits' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 max-w-2xl">
          <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.recordProfitTitle}</h2>
          <form onSubmit={handlePostProfit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.selectInvestor}
                </label>
                <select
                  value={profitUserId}
                  onChange={(e) => setProfitUserId(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
                >
                  {usersList.map((u) => (
                    <option key={u.id} value={u.id}>
                      #{u.id} · {u.username || u.email || u.telegramId} (Deposits:{' '}
                      {formatUsd(u.portfolio.totalDeposits, lang)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.profitDate}
                </label>
                <input
                  type="date"
                  required
                  value={profitDate}
                  onChange={(e) => setProfitDate(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.profitEntryType}
                </label>
                <select
                  value={profitType}
                  onChange={(e) => setProfitType(e.target.value as 'realized' | 'unrealized')}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs"
                >
                  <option value="realized">{t.realizedLabel}</option>
                  <option value="unrealized">{t.unrealizedLabel}</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.profitAmountUsd}
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  dir="ltr"
                  value={profitAmount}
                  onChange={(e) => setProfitAmount(e.target.value)}
                  placeholder="45.50"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                {t.strategyNoteLabel}
              </label>
              <input
                type="text"
                required
                value={profitNote}
                onChange={(e) => setProfitNote(e.target.value)}
                placeholder="Verified market-neutral settlement #..."
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs"
              />
            </div>

            <button
              type="submit"
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-xs font-semibold cursor-pointer"
            >
              {t.recordProfitBtn}
            </button>
          </form>
        </section>
      )}

      {/* Assets & Official Deposit Addresses */}
      {tab === 'assets' && (
        <section className="space-y-4">
          {assetsList.map((asset) => {
            const edit = assetEdits[asset.id] ?? {};
            return (
              <div
                key={asset.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-bold text-[#17191F]">
                      {asset.symbol} · {asset.network} ({asset.networkLabel})
                    </div>
                    <div className="text-xs text-slate-500 font-mono-tabular">
                      Contract: {shortenHash(asset.contractAddress, 10, 8)}
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={edit.isActive ?? asset.isActive}
                      onChange={(e) =>
                        setAssetEdits((prev) => ({
                          ...prev,
                          [asset.id]: { ...prev[asset.id], isActive: e.target.checked },
                        }))
                      }
                    />
                    Active
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t.officialDepositAddress}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={edit.depositAddress ?? asset.depositAddress}
                      onChange={(e) =>
                        setAssetEdits((prev) => ({
                          ...prev,
                          [asset.id]: { ...prev[asset.id], depositAddress: e.target.value },
                        }))
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t.minimumDeposit}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      dir="ltr"
                      value={edit.minDeposit ?? asset.minDeposit}
                      onChange={(e) =>
                        setAssetEdits((prev) => ({
                          ...prev,
                          [asset.id]: { ...prev[asset.id], minDeposit: e.target.value },
                        }))
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                      {t.networkFee}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      dir="ltr"
                      value={edit.withdrawalFee ?? asset.withdrawalFee}
                      onChange={(e) =>
                        setAssetEdits((prev) => ({
                          ...prev,
                          [asset.id]: { ...prev[asset.id], withdrawalFee: e.target.value },
                        }))
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleSaveAsset(asset)}
                    className="min-h-[38px] px-4 rounded-xl bg-[#17191F] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t.saveAddressBtn}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Compliance Licenses & Rial/Platform Settings */}
      {tab === 'compliance' && (
        <div className="space-y-6">
          <section className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#17191F]">{t.referralSettingsTitle}</h2>
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 items-end">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#17191F] min-h-[42px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={refEnabled}
                    onChange={(e) => setRefEnabled(e.target.checked)}
                  />
                  {t.enableReferrals}
                </label>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.referralSignupBonusLabel}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    dir="ltr"
                    value={refSignupBonus}
                    onChange={(e) => setRefSignupBonus(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.referralWithdrawMinSettingLabel}
                  </label>
                  <input
                    type="number"
                    step="5"
                    min="10"
                    dir="ltr"
                    value={refWithdrawMin}
                    onChange={(e) => setRefWithdrawMin(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.commissionRatePct}
                  </label>
                  <input
                    type="number"
                    step="0.005"
                    min="0"
                    max="0.25"
                    dir="ltr"
                    value={refRate}
                    onChange={(e) => setRefRate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#17191F] min-h-[42px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={irrEnabled}
                    onChange={(e) => setIrrEnabled(e.target.checked)}
                  />
                  {t.enableIrrExchange}
                </label>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.irrRateSettingLabel}
                  </label>
                  <input
                    type="number"
                    step="100"
                    min="1"
                    dir="ltr"
                    value={irrRate}
                    onChange={(e) => setIrrRate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.irrFeeSettingLabel}
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    max="0.1"
                    dir="ltr"
                    value={irrFeePct}
                    onChange={(e) => setIrrFeePct(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#17191F] min-h-[42px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={amdEnabled}
                    onChange={(e) => setAmdEnabled(e.target.checked)}
                  />
                  {t.enableAmdExchange}
                </label>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.amdRateSettingLabel}
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    dir="ltr"
                    value={amdRate}
                    onChange={(e) => setAmdRate(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.amdFeeSettingLabel}
                  </label>
                  <input
                    type="number"
                    step="0.001"
                    min="0"
                    max="0.1"
                    dir="ltr"
                    value={amdFeePct}
                    onChange={(e) => setAmdFeePct(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#17191F] min-h-[42px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bonusEnabled}
                    onChange={(e) => setBonusEnabled(e.target.checked)}
                  />
                  {t.enableWelcomeBonus}
                </label>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.welcomeBonusMinLabel}
                  </label>
                  <input
                    type="number"
                    step="10"
                    min="10"
                    dir="ltr"
                    value={bonusMin}
                    onChange={(e) => setBonusMin(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.welcomeBonusAmountLabel}
                  </label>
                  <input
                    type="number"
                    step="5"
                    min="0"
                    max="5000"
                    dir="ltr"
                    value={bonusAmount}
                    onChange={(e) => setBonusAmount(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                  />
                </div>

                <div>
                  <button
                    type="submit"
                    className="min-h-[42px] px-5 rounded-xl bg-[#16A36A] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t.saveSettingsBtn}
                  </button>
                </div>
              </div>
            </form>
          </section>

          <section className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#17191F]">{t.addLicenseTitle}</h2>
            <form onSubmit={handleAddLicense} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.licenseTitleLabel}
                </label>
                <input
                  type="text"
                  required
                  value={licTitle}
                  onChange={(e) => setLicTitle(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.licenseIssuerLabel}
                </label>
                <input
                  type="text"
                  required
                  value={licIssuer}
                  onChange={(e) => setLicIssuer(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.licenseNumberLabel}
                </label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={licNumber}
                  onChange={(e) => setLicNumber(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.licenseJurisdictionLabel}
                </label>
                <input
                  type="text"
                  required
                  value={licJurisdiction}
                  onChange={(e) => setLicJurisdiction(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.licenseUrlLabel}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={licUrl}
                  onChange={(e) => setLicUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.dateCol}
                </label>
                <input
                  type="date"
                  value={licIssuedDate}
                  onChange={(e) => setLicIssuedDate(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="min-h-[42px] px-5 rounded-xl bg-[#17191F] text-white text-xs font-semibold cursor-pointer"
                >
                  {t.registerLicenseBtn}
                </button>
              </div>
            </form>

            {licensesList.length > 0 && (
              <div className="pt-4 border-t border-slate-100 divide-y divide-slate-100 text-xs">
                {licensesList.map((lic) => (
                  <div key={lic.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-bold text-[#17191F]">
                        {lic.title} · {lic.issuer}
                      </div>
                      <div className="text-slate-500 font-mono-tabular">
                        #{lic.licenseNumber} · {lic.jurisdiction}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteLicense(lic.id)}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-50 text-rose-600 font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Audit Logs */}
      {tab === 'audit' && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-5">
          <h2 className="text-base font-semibold text-[#17191F] mb-4">{t.adminAuditTab}</h2>
          <div className="divide-y divide-slate-100 text-xs">
            {auditLogs.map((log) => (
              <div key={log.id} className="py-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#17191F]">
                    {log.action} · {log.targetType} #{log.targetId ?? '—'}
                  </span>
                  <span className="text-slate-500">{formatDateTime(log.createdAt, lang)}</span>
                </div>
                <div className="text-slate-500">Actor: {log.actorLabel}</div>
                <div dir="ltr" className="font-mono-tabular text-[11px] text-slate-500 break-all">
                  {log.details}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
