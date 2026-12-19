import type { Language } from '../types/app.ts';

export function formatUsd(value: number | string | null | undefined, _lang: Language = 'en'): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatIrr(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? Math.floor(num) : 0;
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(safe);
}

export function formatSignedUsd(value: number | string | null | undefined, lang: Language = 'en'): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = formatUsd(Math.abs(safe), lang);
  if (safe > 0) return `+${formatted}`;
  if (safe < 0) return `-${formatted}`;
  return formatted;
}

export function formatPct(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const sign = safe > 0 ? '+' : '';
  return `${sign}${safe.toFixed(2)}%`;
}

export function shortenHash(hash: string | null | undefined, head = 8, tail = 6): string {
  if (!hash) return '—';
  if (hash.length <= head + tail + 3) return hash;
  return `${hash.slice(0, head)}...${hash.slice(-tail)}`;
}

const LOCALE_MAP: Record<Language, string> = {
  en: 'en-US',
  fa: 'fa-IR',
  ar: 'ar-EG',
  hi: 'hi-IN',
  hy: 'hy-AM',
};

export function formatDateTime(iso: string | null | undefined, lang: Language = 'en'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(LOCALE_MAP[lang] ?? 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function getStatusLabel(status: string, t: Record<string, string>): string {
  switch (status) {
    case 'confirmed':
      return t['statusConfirmed'];
    case 'pending':
      return t['statusPending'];
    case 'rejected':
      return t['statusRejected'];
    case 'processing':
      return t['statusProcessing'];
    case 'completed':
      return t['statusCompleted'];
    case 'verified':
      return t['statusVerified'];
    case 'unverified':
      return t['statusUnverified'];
    case 'open':
      return t['statusOpen'];
    case 'answered':
      return t['statusAnswered'];
    case 'closed':
      return t['statusClosed'];
    case 'approved':
      return t['statusApproved'];
    case 'active':
      return t['statusActive'];
    case 'awaiting_deposit':
      return t['statusAwaitingDeposit'];
    case 'paused':
      return t['statusPaused'];
    default:
      return status;
  }
}

export function getStatusTextClass(status: string): string {
  switch (status) {
    case 'confirmed':
    case 'completed':
    case 'verified':
    case 'approved':
    case 'active':
    case 'credited':
    case 'answered':
      return 'text-[#16A36A]';
    case 'processing':
    case 'pending':
    case 'awaiting_deposit':
    case 'open':
      return 'text-[#2563EB]';
    case 'rejected':
    case 'paused':
    case 'restricted':
      return 'text-rose-600';
    default:
      return 'text-slate-600';
  }
}
