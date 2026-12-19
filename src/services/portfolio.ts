import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  deposits,
  exchangeOrders,
  platformSettings,
  profitEntries,
  referralClaims,
  referralRewards,
  users,
  welcomeBonuses,
  withdrawals,
} from '../db/schema.ts';

export interface PerformancePoint {
  date: string;
  portfolioValue: number;
  netPrincipal: number;
  cumulativeRealizedProfit: number;
  dailyProfit: number;
  dailyReturnPct: number;
}

export interface PortfolioSummary {
  totalPortfolioValue: number;
  totalDeposits: number;
  totalWithdrawals: number;
  pendingWithdrawals: number;
  realizedProfit: number;
  unrealizedProfit: number;
  todayRealizedProfit: number;
  referralCredits: number;
  approvedReferralCredits: number;
  pendingReferralClaim: number;
  referralWithdrawMin: number;
  welcomeBonusCredits: number;
  welcomeBonusEnabled: boolean;
  welcomeBonusMin: number;
  welcomeBonusAmount: number;
  availableBalance: number;
  lockedBalance: number;
  nextUnlockAt: string | null;
  investmentStatus: string;
  performanceSeries: {
    '7d': PerformancePoint[];
    '30d': PerformancePoint[];
    '90d': PerformancePoint[];
    all: PerformancePoint[];
  };
}

function toNum(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toDateKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export async function getPlatformSettingsMap(): Promise<Record<string, string>> {
  const rows = await db.select().from(platformSettings);
  const map: Record<string, string> = {
    referral_enabled: 'true',
    referral_commission_rate: '0.05',
    referral_signup_bonus: '5',
    referral_withdraw_min: '100',
    referral_trigger: 'signup_and_verified_deposit',
    irr_exchange_enabled: 'true',
    irr_exchange_rate: '685000',
    irr_exchange_fee_pct: '0.01',
    amd_exchange_enabled: 'true',
    amd_exchange_rate: '395',
    amd_exchange_fee_pct: '0.01',
    first_deposit_bonus_enabled: 'true',
    first_deposit_bonus_min: '300',
    first_deposit_bonus_amount: '200',
  };
  for (const row of rows) {
    map[row.key] = row.value;
  }
  return map;
}

export async function maybeCreditReferralForSignup(
  referrerUserId: number,
  referredUserId: number,
): Promise<void> {
  if (!referrerUserId || !referredUserId || referrerUserId === referredUserId) return;
  try {
    const settings = await getPlatformSettingsMap();
    if (settings['referral_enabled'] !== 'true') return;

    const bonus = Number(settings['referral_signup_bonus'] ?? '5');
    if (!Number.isFinite(bonus) || bonus <= 0) return;

    const existing = await db
      .select({ id: referralRewards.id })
      .from(referralRewards)
      .where(
        and(
          eq(referralRewards.referredUserId, referredUserId),
          eq(referralRewards.sourceType, 'signup_bonus'),
        ),
      )
      .limit(1);

    if (existing.length > 0) return;

    await db.insert(referralRewards).values({
      referrerUserId,
      referredUserId,
      sourceType: 'signup_bonus',
      sourceRecordId: referredUserId,
      commissionRate: '0.0000',
      rewardAmount: bonus.toFixed(6),
      status: 'credited',
    });
  } catch (error) {
    console.error('Failed to credit referral signup bonus:', error);
  }
}

export async function maybeCreditFirstDepositBonus(
  userId: number,
  depositId: number,
  verifiedAmount: number,
  confirmedAt = new Date(),
): Promise<boolean> {
  if (!userId || !depositId || !Number.isFinite(verifiedAmount) || verifiedAmount <= 0) {
    return false;
  }
  try {
    const settings = await getPlatformSettingsMap();
    if (settings['first_deposit_bonus_enabled'] !== 'true') return false;

    const minQualifying = Number(settings['first_deposit_bonus_min'] ?? '300');
    const bonusAmount = Number(settings['first_deposit_bonus_amount'] ?? '200');
    if (
      !Number.isFinite(minQualifying) ||
      !Number.isFinite(bonusAmount) ||
      bonusAmount <= 0 ||
      verifiedAmount < minQualifying
    ) {
      return false;
    }

    // Must be the user's first confirmed deposit (never awarded on subsequent deposits)
    const confirmedDeps = await db
      .select({ id: deposits.id })
      .from(deposits)
      .where(and(eq(deposits.userId, userId), eq(deposits.status, 'confirmed')))
      .orderBy(asc(deposits.createdAt), asc(deposits.id))
      .limit(2);

    if (confirmedDeps.length > 1 || (confirmedDeps.length === 1 && confirmedDeps[0].id !== depositId)) {
      return false;
    }

    const unlockAt = new Date(confirmedAt.getTime() + 48 * 60 * 60 * 1000);
    const inserted = await db
      .insert(welcomeBonuses)
      .values({
        userId,
        depositId,
        qualifyingAmount: verifiedAmount.toFixed(6),
        bonusAmount: bonusAmount.toFixed(6),
        status: 'credited',
        unlockAt,
      })
      .onConflictDoNothing({ target: welcomeBonuses.userId })
      .returning();

    if (inserted.length === 0) {
      return false;
    }

    await recordAuditLog({
      actorUserId: userId,
      action: 'WELCOME_BONUS_CREDITED',
      targetType: 'welcome_bonus',
      targetId: inserted[0].id,
      details: {
        depositId,
        qualifyingAmount: verifiedAmount,
        bonusAmount,
        unlockAt: unlockAt.toISOString(),
      },
    });
    return true;
  } catch (error) {
    console.error('Failed to credit first-deposit welcome bonus:', error);
    return false;
  }
}

export async function getUserPortfolioLedger(userId: number) {
  try {
    const [
      userRows,
      userDeposits,
      userWithdrawals,
      userExchanges,
      userProfits,
      userReferrals,
      userReferralClaims,
      userWelcomeBonuses,
      settings,
    ] = await Promise.all([
      db.select().from(users).where(eq(users.id, userId)).limit(1),
      db
        .select()
        .from(deposits)
        .where(eq(deposits.userId, userId))
        .orderBy(desc(deposits.createdAt)),
      db
        .select()
        .from(withdrawals)
        .where(eq(withdrawals.userId, userId))
        .orderBy(desc(withdrawals.createdAt)),
      db
        .select()
        .from(exchangeOrders)
        .where(eq(exchangeOrders.userId, userId))
        .orderBy(desc(exchangeOrders.createdAt)),
      db
        .select()
        .from(profitEntries)
        .where(eq(profitEntries.userId, userId))
        .orderBy(asc(profitEntries.entryDate), asc(profitEntries.id)),
      db
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.referrerUserId, userId))
        .orderBy(desc(referralRewards.createdAt)),
      db
        .select()
        .from(referralClaims)
        .where(eq(referralClaims.userId, userId))
        .orderBy(desc(referralClaims.createdAt)),
      db
        .select()
        .from(welcomeBonuses)
        .where(eq(welcomeBonuses.userId, userId))
        .orderBy(desc(welcomeBonuses.createdAt)),
      getPlatformSettingsMap(),
    ]);

    const user = userRows[0];
    const todayKey = toDateKey(new Date());
    const referralWithdrawMin = Number(settings['referral_withdraw_min'] ?? '100');
    const welcomeBonusEnabled = settings['first_deposit_bonus_enabled'] === 'true';
    const welcomeBonusMin = Number(settings['first_deposit_bonus_min'] ?? '300');
    const welcomeBonusAmount = Number(settings['first_deposit_bonus_amount'] ?? '200');

    let totalDeposits = 0;
    for (const dep of userDeposits) {
      if (dep.status === 'confirmed') {
        totalDeposits += toNum(dep.verifiedAmount ?? dep.submittedAmount);
      }
    }

    let totalWithdrawals = 0;
    let pendingWithdrawals = 0;
    for (const wd of userWithdrawals) {
      if (wd.status === 'completed') {
        totalWithdrawals += toNum(wd.amount);
      } else if (wd.status === 'pending' || wd.status === 'processing') {
        pendingWithdrawals += toNum(wd.amount);
      }
    }
    for (const ex of userExchanges) {
      if (ex.status === 'completed') {
        totalWithdrawals += toNum(ex.usdAmount);
      } else if (ex.status === 'pending' || ex.status === 'processing') {
        pendingWithdrawals += toNum(ex.usdAmount);
      }
    }

    let realizedProfit = 0;
    let unrealizedProfit = 0;
    let todayRealizedProfit = 0;
    for (const pe of userProfits) {
      const amt = toNum(pe.profitAmount);
      if (pe.entryType === 'realized') {
        realizedProfit += amt;
        if (pe.entryDate === todayKey) {
          todayRealizedProfit += amt;
        }
      } else {
        unrealizedProfit += amt;
      }
    }

    let referralCredits = 0;
    for (const ref of userReferrals) {
      if (ref.status === 'credited') {
        referralCredits += toNum(ref.rewardAmount);
      }
    }

    // Referral credits only unlock for withdrawal after reaching $100+ AND Admin approval
    let approvedReferralCredits = 0;
    let pendingReferralClaim = 0;
    for (const cl of userReferralClaims) {
      if (cl.status === 'approved') {
        approvedReferralCredits += toNum(cl.amount);
      } else if (cl.status === 'pending') {
        pendingReferralClaim += toNum(cl.amount);
      }
    }

    // First-deposit promotional welcome bonus ($200 on first deposit >= $300)
    let welcomeBonusCredits = 0;
    for (const wb of userWelcomeBonuses) {
      if (wb.status === 'credited') {
        welcomeBonusCredits += toNum(wb.bonusAmount);
      }
    }

    const LOCKUP_MS = 48 * 60 * 60 * 1000;
    const nowMs = Date.now();
    let lockedBalance = 0;
    let nextUnlockMs: number | null = null;

    for (const dep of userDeposits) {
      if (dep.status === 'confirmed') {
        const confirmedAt = (dep.verifiedAt ?? dep.createdAt).getTime();
        const unlockAt = confirmedAt + LOCKUP_MS;
        if (unlockAt > nowMs) {
          lockedBalance += toNum(dep.verifiedAmount ?? dep.submittedAmount);
          if (nextUnlockMs === null || unlockAt < nextUnlockMs) {
            nextUnlockMs = unlockAt;
          }
        }
      }
    }

    for (const wb of userWelcomeBonuses) {
      if (wb.status === 'credited') {
        const unlockAt = wb.unlockAt.getTime();
        if (unlockAt > nowMs) {
          lockedBalance += toNum(wb.bonusAmount);
          if (nextUnlockMs === null || unlockAt < nextUnlockMs) {
            nextUnlockMs = unlockAt;
          }
        }
      }
    }

    const totalPortfolioValue = Number(
      (
        totalDeposits +
        realizedProfit +
        unrealizedProfit +
        approvedReferralCredits +
        welcomeBonusCredits -
        totalWithdrawals
      ).toFixed(2),
    );
    const grossAvailable = Math.max(
      0,
      totalDeposits +
        realizedProfit +
        approvedReferralCredits +
        welcomeBonusCredits -
        totalWithdrawals -
        pendingWithdrawals,
    );
    const availableBalance = Number(Math.max(0, grossAvailable - lockedBalance).toFixed(2));

    // Build chronological daily series strictly from verified accounting events
    const dateEvents = new Map<
      string,
      {
        depositDelta: number;
        withdrawalDelta: number;
        realizedDelta: number;
        unrealizedDelta: number;
        referralDelta: number;
      }
    >();

    const touchDate = (date: string) => {
      if (!dateEvents.has(date)) {
        dateEvents.set(date, {
          depositDelta: 0,
          withdrawalDelta: 0,
          realizedDelta: 0,
          unrealizedDelta: 0,
          referralDelta: 0,
        });
      }
      return dateEvents.get(date)!;
    };

    for (const dep of userDeposits) {
      if (dep.status === 'confirmed') {
        const dt = toDateKey(dep.verifiedAt ?? dep.createdAt);
        touchDate(dt).depositDelta += toNum(dep.verifiedAmount ?? dep.submittedAmount);
      }
    }

    for (const wd of userWithdrawals) {
      if (wd.status === 'completed') {
        const dt = toDateKey(wd.reviewedAt ?? wd.createdAt);
        touchDate(dt).withdrawalDelta += toNum(wd.amount);
      }
    }

    for (const ex of userExchanges) {
      if (ex.status === 'completed') {
        const dt = toDateKey(ex.reviewedAt ?? ex.createdAt);
        touchDate(dt).withdrawalDelta += toNum(ex.usdAmount);
      }
    }

    for (const pe of userProfits) {
      const bucket = touchDate(pe.entryDate);
      if (pe.entryType === 'realized') {
        bucket.realizedDelta += toNum(pe.profitAmount);
      } else {
        bucket.unrealizedDelta += toNum(pe.profitAmount);
      }
    }

    for (const cl of userReferralClaims) {
      if (cl.status === 'approved') {
        touchDate(toDateKey(cl.reviewedAt ?? cl.createdAt)).referralDelta += toNum(cl.amount);
      }
    }

    for (const wb of userWelcomeBonuses) {
      if (wb.status === 'credited') {
        touchDate(toDateKey(wb.createdAt)).referralDelta += toNum(wb.bonusAmount);
      }
    }

    const sortedDates = Array.from(dateEvents.keys()).sort();
    const allPoints: PerformancePoint[] = [];
    let runPrincipal = 0;
    let runRealized = 0;
    let runUnrealized = 0;
    let runReferral = 0;

    for (const dt of sortedDates) {
      const ev = dateEvents.get(dt)!;
      const basisBefore = Math.max(0, runPrincipal + runRealized + runReferral);
      runPrincipal += ev.depositDelta - ev.withdrawalDelta;
      runRealized += ev.realizedDelta;
      runUnrealized += ev.unrealizedDelta;
      runReferral += ev.referralDelta;

      const netPrincipal = Math.max(0, runPrincipal);
      const portfolioValue = Number(
        (runPrincipal + runRealized + runUnrealized + runReferral).toFixed(2),
      );
      const dailyProfit = Number(ev.realizedDelta.toFixed(2));
      const dailyReturnPct =
        basisBefore > 0 ? Number(((ev.realizedDelta / basisBefore) * 100).toFixed(2)) : 0;

      allPoints.push({
        date: dt,
        portfolioValue,
        netPrincipal: Number(netPrincipal.toFixed(2)),
        cumulativeRealizedProfit: Number(runRealized.toFixed(2)),
        dailyProfit,
        dailyReturnPct,
      });
    }

    const sliceDays = (days: number) => {
      if (allPoints.length === 0) return [];
      const cutoff = new Date();
      cutoff.setUTCDate(cutoff.getUTCDate() - days);
      const cutoffKey = toDateKey(cutoff);
      return allPoints.filter((p) => p.date >= cutoffKey);
    };

    const computedStatus =
      user?.investmentStatus && user.investmentStatus !== 'awaiting_deposit'
        ? user.investmentStatus
        : totalDeposits > 0
          ? 'active'
          : 'awaiting_deposit';

    return {
      summary: {
        totalPortfolioValue,
        totalDeposits: Number(totalDeposits.toFixed(2)),
        totalWithdrawals: Number(totalWithdrawals.toFixed(2)),
        pendingWithdrawals: Number(pendingWithdrawals.toFixed(2)),
        realizedProfit: Number(realizedProfit.toFixed(2)),
        unrealizedProfit: Number(unrealizedProfit.toFixed(2)),
        todayRealizedProfit: Number(todayRealizedProfit.toFixed(2)),
        referralCredits: Number(referralCredits.toFixed(2)),
        approvedReferralCredits: Number(approvedReferralCredits.toFixed(2)),
        pendingReferralClaim: Number(pendingReferralClaim.toFixed(2)),
        referralWithdrawMin,
        welcomeBonusCredits: Number(welcomeBonusCredits.toFixed(2)),
        welcomeBonusEnabled,
        welcomeBonusMin,
        welcomeBonusAmount,
        availableBalance,
        lockedBalance: Number(lockedBalance.toFixed(2)),
        nextUnlockAt: nextUnlockMs ? new Date(nextUnlockMs).toISOString() : null,
        investmentStatus: computedStatus,
        performanceSeries: {
          '7d': sliceDays(7),
          '30d': sliceDays(30),
          '90d': sliceDays(90),
          all: allPoints,
        },
      } satisfies PortfolioSummary,
      deposits: userDeposits,
      withdrawals: userWithdrawals,
      exchangeOrders: userExchanges,
      profitEntries: [...userProfits].reverse(),
      referrals: userReferrals,
      referralClaims: userReferralClaims,
      welcomeBonuses: userWelcomeBonuses,
    };
  } catch (error) {
    console.error('Failed to compute user portfolio ledger:', error);
    throw new Error('Failed to load portfolio ledger', { cause: error });
  }
}

export async function recordAuditLog(params: {
  actorUserId: number | null;
  action: string;
  targetType: string;
  targetId?: string | number | null;
  details: Record<string, unknown>;
  ipAddress?: string | null;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId !== undefined && params.targetId !== null ? String(params.targetId) : null,
      details: JSON.stringify(params.details),
      ipAddress: params.ipAddress ?? null,
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}
