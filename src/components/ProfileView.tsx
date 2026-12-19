import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Copy,
  FileBadge2,
  LogOut,
  MessageSquare,
  Send,
  Shield,
  ShieldCheck,
  Upload,
  Users,
} from 'lucide-react';
import { LANGUAGE_OPTIONS, translations } from '../i18n/translations.ts';
import { formatDateTime, formatUsd, getStatusLabel, getStatusTextClass } from '../lib/format.ts';
import type {
  ComplianceLicense,
  KycSubmission,
  Language,
  PortfolioPayload,
  ReferralData,
  SupportTicket,
} from '../types/app.ts';

interface ProfileViewProps {
  portfolio: PortfolioPayload;
  referral: ReferralData | null;
  kycSubmission: KycSubmission | null;
  supportTickets: SupportTicket[];
  complianceLicenses: ComplianceLicense[];
  lang: Language;
  onChangeLang: (lang: Language) => void;
  onSubmitKyc: (payload: {
    documentType: 'national_id' | 'passport';
    fullLegalName: string;
    documentNumber: string;
    nationality: string;
    dateOfBirth: string;
    frontImageData: string;
  }) => Promise<void>;
  onClaimReferral: () => Promise<void>;
  onCreateTicket: (payload: {
    subject: string;
    category: string;
    message: string;
  }) => Promise<void>;
  onReplyTicket: (ticketId: number, message: string) => Promise<void>;
  onOpenAdmin: () => void;
  onSignOut: () => void;
}

const SAFE_IMAGE_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file'));
      img.onload = () => {
        const maxWidth = 1200;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Image processing unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function ProfileView({
  portfolio,
  referral,
  kycSubmission,
  supportTickets,
  complianceLicenses,
  lang,
  onChangeLang,
  onSubmitKyc,
  onClaimReferral,
  onCreateTicket,
  onReplyTicket,
  onOpenAdmin,
  onSignOut,
}: ProfileViewProps) {
  const t = translations[lang];
  const { user, summary } = portfolio;
  const [copiedRef, setCopiedRef] = useState(false);
  const [claimingRef, setClaimingRef] = useState(false);
  const [claimFeedback, setClaimFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // KYC form state
  const [docType, setDocType] = useState<'national_id' | 'passport'>('national_id');
  const [legalName, setLegalName] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [nationality, setNationality] = useState('');
  const [dob, setDob] = useState('');
  const [docImageData, setDocImageData] = useState('');
  const [kycSubmitting, setKycSubmitting] = useState(false);
  const [kycFeedback, setKycFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Support ticket state
  const [ticketCategory, setTicketCategory] = useState('general');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketFeedback, setTicketFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [replyingId, setReplyingId] = useState<number | null>(null);

  const referralUrl = `${window.location.origin}/?ref=${referral?.referralCode || user.referralCode}`;
  const currentKycStatus = kycSubmission?.status || user.kycStatus || 'unverified';

  const handleCopyReferral = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl);
      setCopiedRef(true);
      setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleKycFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setKycFeedback(null);
    try {
      const compressed = await compressImageFile(file);
      if (compressed.length > 2_400_000) {
        setKycFeedback({ type: 'err', msg: 'Image too large after compression. Please pick a smaller image.' });
        return;
      }
      setDocImageData(compressed);
    } catch (err) {
      setKycFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to process image',
      });
    }
  };

  const handleKycSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setKycFeedback(null);
    if (!docImageData || !SAFE_IMAGE_RE.test(docImageData)) {
      setKycFeedback({ type: 'err', msg: t.kycPhotoLabel });
      return;
    }
    setKycSubmitting(true);
    try {
      await onSubmitKyc({
        documentType: docType,
        fullLegalName: legalName.trim(),
        documentNumber: docNumber.trim(),
        nationality: nationality.trim(),
        dateOfBirth: dob,
        frontImageData: docImageData,
      });
      setKycFeedback({
        type: 'ok',
        msg: t.kycPendingNotice,
      });
    } catch (err) {
      setKycFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to submit KYC',
      });
    } finally {
      setKycSubmitting(false);
    }
  };

  const handleTicketCreate = async (e: FormEvent) => {
    e.preventDefault();
    setTicketFeedback(null);
    setTicketSubmitting(true);
    try {
      await onCreateTicket({
        subject: ticketSubject.trim(),
        category: ticketCategory,
        message: ticketMessage.trim(),
      });
      setTicketSubject('');
      setTicketMessage('');
      setTicketFeedback({
        type: 'ok',
        msg: 'Support ticket opened.',
      });
    } catch (err) {
      setTicketFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to create ticket',
      });
    } finally {
      setTicketSubmitting(false);
    }
  };

  const handleSendReply = async (ticketId: number) => {
    const text = (replyDrafts[ticketId] || '').trim();
    if (!text) return;
    setReplyingId(ticketId);
    try {
      await onReplyTicket(ticketId, text);
      setReplyDrafts((prev) => ({ ...prev, [ticketId]: '' }));
    } finally {
      setReplyingId(null);
    }
  };

  const categoryLabel = (cat: string) => {
    switch (cat) {
      case 'deposit':
        return t.catDeposit;
      case 'withdrawal':
        return t.catWithdrawal;
      case 'kyc':
        return t.catKyc;
      case 'exchange':
        return t.catExchange;
      default:
        return t.catGeneral;
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17191F]">{t.profileTitle}</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {user.fullName || user.username || user.email || `User #${user.id}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {user.role === 'admin' && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#17191F] hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              {t.openAdminDashboard}
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F7F8FA] hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            {t.signOut}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Account Details & 5-Language Switcher */}
        <section className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <div className="divide-y divide-slate-100 text-sm">
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.telegramIdLabel}</span>
              <span className="font-mono-tabular font-semibold text-[#17191F]">
                {user.telegramId || '—'}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.usernameLabel}</span>
              <span className="font-semibold text-[#17191F]">
                {user.username ? `@${user.username}` : '—'}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.emailLabel}</span>
              <span className="font-mono-tabular text-xs text-[#17191F]">
                {user.email || '—'}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.registrationDate}</span>
              <span className="text-[#17191F]">{formatDateTime(user.createdAt, lang)}</span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.accountStatusLabel}</span>
              <span className={`font-semibold ${getStatusTextClass(user.accountStatus)}`}>
                {getStatusLabel(user.accountStatus, t)}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.kycTitle}</span>
              <span className={`font-semibold ${getStatusTextClass(currentKycStatus)}`}>
                {getStatusLabel(currentKycStatus, t)}
              </span>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <span className="text-slate-500">{t.totalPortfolioValue}</span>
              <span className="font-mono-tabular font-bold text-[#17191F]">
                {formatUsd(summary.totalPortfolioValue, lang)}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <span className="block text-sm font-medium text-slate-600">{t.languagePreference}</span>
            <div className="flex flex-wrap gap-1.5 p-1.5 bg-[#F7F8FA] rounded-xl border border-slate-200/70">
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => onChangeLang(opt.code)}
                  className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    lang === opt.code
                      ? 'bg-white text-[#17191F] shadow-sm'
                      : 'text-slate-500 hover:text-[#17191F]'
                  }`}
                >
                  {opt.nativeLabel}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Referral Program ($5 Signup Bonus, $100 Minimum + Admin Approval) */}
        <section className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#17191F] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#16A36A]" />
              {t.referralProgramTitle}
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t.referralSubtitle}</p>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70">
              <div className="text-[11px] text-slate-500">{t.invitedUsersCount}</div>
              <div className="mt-1 text-lg font-bold font-mono-tabular text-[#17191F]">
                {referral?.invitedCount ?? 0}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70">
              <div className="text-[11px] text-slate-500">{t.referralCommission}</div>
              <div className="mt-1 text-lg font-bold font-mono-tabular text-[#2563EB]">
                {formatUsd(referral?.signupBonus ?? 5, lang)}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70">
              <div className="text-[11px] text-slate-500">{t.referralEarnings}</div>
              <div className="mt-1 text-lg font-bold font-mono-tabular text-[#16A36A]">
                {formatUsd(referral?.totalEarned ?? 0, lang)}
              </div>
            </div>
          </div>

          {/* $100 Threshold Progress & Admin Approval Claim */}
          {(() => {
            const minThreshold = referral?.withdrawMin ?? 100;
            const unclaimed = referral?.unclaimedEarned ?? 0;
            const approved = referral?.approvedEarned ?? 0;
            const pct = Math.min(100, Math.round((unclaimed / minThreshold) * 100));
            const eligible = unclaimed >= minThreshold;
            return (
              <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#17191F]">{t.referralUnclaimedLabel}</span>
                  <span className="font-mono-tabular font-bold text-[#17191F]">
                    {formatUsd(unclaimed, lang)} / {formatUsd(minThreshold, lang)}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full bg-[#16A36A] transition-all"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{t.referralApprovedLabel}</span>
                  <span className="font-mono-tabular font-semibold text-[#16A36A]">
                    {formatUsd(approved, lang)}
                  </span>
                </div>
                {!eligible && (
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    {t.referralBelowMinNotice}
                  </p>
                )}
                {claimFeedback && (
                  <div
                    className={`p-2.5 rounded-lg text-xs border ${
                      claimFeedback.type === 'ok'
                        ? 'bg-[#16A36A]/8 border-[#16A36A]/25 text-[#16A36A]'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    {claimFeedback.msg}
                  </div>
                )}
                <button
                  type="button"
                  disabled={!eligible || claimingRef}
                  onClick={async () => {
                    setClaimFeedback(null);
                    setClaimingRef(true);
                    try {
                      await onClaimReferral();
                      setClaimFeedback({
                        type: 'ok',
                        msg: 'Referral claim submitted for Admin approval.',
                      });
                    } catch (err) {
                      setClaimFeedback({
                        type: 'err',
                        msg: err instanceof Error ? err.message : 'Claim failed',
                      });
                    } finally {
                      setClaimingRef(false);
                    }
                  }}
                  className="w-full min-h-[40px] px-4 rounded-xl bg-[#17191F] hover:bg-slate-800 disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                >
                  {claimingRef ? t.submitting : t.referralClaimBtn}
                </button>
              </div>
            );
          })()}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1.5">
              {t.personalReferralLink}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                readOnly
                dir="ltr"
                value={referralUrl}
                className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F]"
              />
              <button
                type="button"
                onClick={handleCopyReferral}
                className="min-h-[42px] px-4 rounded-xl bg-[#16A36A] hover:bg-[#138A59] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedRef ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedRef ? t.copied : t.copyLink}
              </button>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-600 mb-2.5">{t.referralHistory}</h3>
            {(!referral || (referral.rewards.length === 0 && (referral.claims?.length ?? 0) === 0)) ? (
              <p className="text-xs text-slate-500 py-3">{t.noReferralsYet}</p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {referral.claims?.map((cl) => (
                  <div key={`cl-${cl.id}`} className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-600">
                      Claim #{cl.id} ·{' '}
                      <span className={`font-semibold ${getStatusTextClass(cl.status)}`}>
                        {getStatusLabel(cl.status, t)}
                      </span>{' '}
                      · {formatDateTime(cl.createdAt, lang)}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#2563EB]">
                      {formatUsd(cl.amount, lang)}
                    </span>
                  </div>
                ))}
                {referral.rewards.map((rw) => (
                  <div key={rw.id} className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-600">
                      {rw.sourceType === 'signup_bonus' ? 'Signup Bonus' : rw.sourceType} ·{' '}
                      {formatDateTime(rw.createdAt, lang)}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#16A36A]">
                      +{formatUsd(rw.rewardAmount, lang)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Identity Verification (KYC: National ID Card or Passport) */}
        <section className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#17191F] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#16A36A]" />
                {t.kycTitle}
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t.kycSubtitle}</p>
            </div>
            <span className={`text-xs font-bold shrink-0 ${getStatusTextClass(currentKycStatus)}`}>
              {getStatusLabel(currentKycStatus, t)}
            </span>
          </div>

          {currentKycStatus === 'verified' ? (
            <div className="p-4 rounded-xl bg-[#16A36A]/8 border border-[#16A36A]/25 text-xs text-[#16A36A] space-y-1">
              <div className="font-semibold">{t.kycVerifiedNotice}</div>
              {kycSubmission && (
                <div className="text-slate-600">
                  {kycSubmission.documentType === 'passport' ? t.kycPassport : t.kycNationalId} ·{' '}
                  {kycSubmission.fullLegalName}
                </div>
              )}
            </div>
          ) : currentKycStatus === 'pending' && kycSubmission ? (
            <div className="p-4 rounded-xl bg-[#2563EB]/8 border border-[#2563EB]/20 text-xs text-[#2563EB] space-y-1">
              <div className="font-semibold">{t.kycPendingNotice}</div>
              <div className="text-slate-600">
                {kycSubmission.documentType === 'passport' ? t.kycPassport : t.kycNationalId} ·{' '}
                {kycSubmission.fullLegalName} · {formatDateTime(kycSubmission.createdAt, lang)}
              </div>
            </div>
          ) : (
            <form onSubmit={handleKycSubmit} className="space-y-3.5">
              {kycSubmission?.status === 'rejected' && kycSubmission.reviewerNotes && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                  {kycSubmission.reviewerNotes}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.kycDocTypeLabel}
                </label>
                <div className="flex p-1 bg-[#F7F8FA] rounded-xl border border-slate-200/70 gap-1">
                  <button
                    type="button"
                    onClick={() => setDocType('national_id')}
                    className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                      docType === 'national_id'
                        ? 'bg-white text-[#17191F] shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {t.kycNationalId}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDocType('passport')}
                    className={`flex-1 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                      docType === 'passport'
                        ? 'bg-white text-[#17191F] shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {t.kycPassport}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.kycFullNameLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.kycDocNumberLabel}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={docNumber}
                    onChange={(e) => setDocNumber(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.kycNationalityLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={nationality}
                    onChange={(e) => setNationality(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    {t.kycDobLabel}
                  </label>
                  <input
                    type="date"
                    required
                    value={dob}
                    onChange={(e) => setDob(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs font-mono-tabular text-[#17191F]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                  {t.kycPhotoLabel}
                </label>
                <label className="flex items-center justify-center gap-2 min-h-[46px] px-4 rounded-xl bg-[#F7F8FA] hover:bg-slate-100 border border-dashed border-slate-300 text-xs font-semibold text-[#17191F] cursor-pointer">
                  <Upload className="w-4 h-4 text-[#16A36A]" />
                  <span>{docImageData ? t.copied : t.kycPhotoLabel}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleKycFile}
                    className="sr-only"
                  />
                </label>
                {docImageData && SAFE_IMAGE_RE.test(docImageData) && (
                  <img
                    src={docImageData}
                    alt="Document preview"
                    className="mt-2.5 h-28 w-auto rounded-xl border border-slate-200 object-cover"
                  />
                )}
              </div>

              {kycFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs border ${
                    kycFeedback.type === 'ok'
                      ? 'bg-[#16A36A]/8 border-[#16A36A]/25 text-[#16A36A]'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {kycFeedback.msg}
                </div>
              )}

              <button
                type="submit"
                disabled={kycSubmitting}
                className="w-full min-h-[44px] px-5 py-2 rounded-xl bg-[#16A36A] hover:bg-[#138A59] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {kycSubmitting ? t.submitting : t.kycSubmitBtn}
              </button>
            </form>
          )}
        </section>

        {/* In-App Support Desk */}
        <section className="lg:col-span-6 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#17191F] flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#2563EB]" />
              {t.supportTitle}
            </h2>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">{t.supportSubtitle}</p>
          </div>

          <form onSubmit={handleTicketCreate} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.supportCategoryLabel}
                </label>
                <select
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
                >
                  <option value="general">{t.catGeneral}</option>
                  <option value="deposit">{t.catDeposit}</option>
                  <option value="withdrawal">{t.catWithdrawal}</option>
                  <option value="kyc">{t.catKyc}</option>
                  <option value="exchange">{t.catExchange}</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {t.supportSubjectLabel}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  maxLength={140}
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {t.supportMessageLabel}
              </label>
              <textarea
                required
                rows={2}
                minLength={3}
                maxLength={2000}
                value={ticketMessage}
                onChange={(e) => setTicketMessage(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F7F8FA] border border-slate-200 text-xs text-[#17191F]"
              />
            </div>

            {ticketFeedback && (
              <div
                className={`p-3 rounded-xl text-xs border ${
                  ticketFeedback.type === 'ok'
                    ? 'bg-[#16A36A]/8 border-[#16A36A]/25 text-[#16A36A]'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {ticketFeedback.msg}
              </div>
            )}

            <button
              type="submit"
              disabled={ticketSubmitting}
              className="min-h-[42px] px-5 rounded-xl bg-[#17191F] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {t.supportSendBtn}
            </button>
          </form>

          <div className="pt-3 border-t border-slate-100 space-y-3">
            {supportTickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">{t.supportEmpty}</p>
            ) : (
              supportTickets.map((tk) => (
                <div
                  key={tk.id}
                  className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-[#17191F]">{tk.subject}</div>
                      <div className="text-[11px] text-slate-500">
                        #{tk.id} · {categoryLabel(tk.category)} · {formatDateTime(tk.updatedAt, lang)}
                      </div>
                    </div>
                    <span className={`text-xs font-semibold shrink-0 ${getStatusTextClass(tk.status)}`}>
                      {getStatusLabel(tk.status, t)}
                    </span>
                  </div>

                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {tk.messages.map((m) => (
                      <div
                        key={m.id}
                        className={`p-2.5 rounded-lg text-xs ${
                          m.senderRole === 'admin'
                            ? 'bg-white border border-[#16A36A]/25 text-[#17191F]'
                            : 'bg-white border border-slate-200/70 text-slate-700'
                        }`}
                      >
                        <div className="text-[10px] font-semibold text-slate-400 mb-0.5">
                          {m.senderRole === 'admin' ? t.brandName : t.usernameLabel} ·{' '}
                          {formatDateTime(m.createdAt, lang)}
                        </div>
                        <div className="leading-relaxed whitespace-pre-wrap">{m.message}</div>
                      </div>
                    ))}
                  </div>

                  {tk.status !== 'closed' && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={replyDrafts[tk.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [tk.id]: e.target.value }))
                        }
                        placeholder={t.supportReplyPlaceholder}
                        className="flex-1 min-h-[38px] px-3 rounded-lg bg-white border border-slate-200 text-xs text-[#17191F]"
                      />
                      <button
                        type="button"
                        disabled={replyingId === tk.id}
                        onClick={() => handleSendReply(tk.id)}
                        className="min-h-[38px] px-3.5 rounded-lg bg-[#16A36A] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {t.supportReplyBtn}
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* 48-Hour Settlement Policy & Verifiable Licenses Registry */}
        <section className="lg:col-span-12 bg-white rounded-2xl border border-slate-200/80 p-5 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 space-y-1.5">
              <h2 className="text-sm font-semibold text-[#17191F]">{t.lockupAgreementTitle}</h2>
              <p className="text-xs text-slate-600 leading-relaxed">{t.lockupAgreementBody}</p>
            </div>

            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[#17191F] flex items-center gap-2">
                <FileBadge2 className="w-4 h-4 text-[#2563EB]" />
                {t.complianceTitle}
              </h2>
              {complianceLicenses.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 rounded-xl bg-[#F7F8FA] border border-slate-200/70 leading-relaxed">
                  {t.complianceEmptyNotice}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {complianceLicenses.map((lic) => {
                    const safeUrl =
                      lic.verificationUrl && /^https?:\/\//i.test(lic.verificationUrl)
                        ? lic.verificationUrl
                        : null;
                    return (
                      <div
                        key={lic.id}
                        className="p-3.5 rounded-xl bg-[#F7F8FA] border border-slate-200/70 text-xs space-y-1"
                      >
                        <div className="font-bold text-[#17191F]">{lic.title}</div>
                        <div className="text-slate-600">
                          {lic.issuer} · {lic.jurisdiction}
                        </div>
                        <div dir="ltr" className="font-mono-tabular text-slate-500">
                          #{lic.licenseNumber}
                          {lic.issuedDate ? ` · ${lic.issuedDate}` : ''}
                        </div>
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block text-[#2563EB] font-semibold hover:underline pt-0.5"
                          >
                            {safeUrl}
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
