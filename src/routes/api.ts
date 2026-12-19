import crypto from 'node:crypto';
import { and, desc, eq, ilike, lte, or } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { db } from '../db/index.ts';
import {
  auditLogs,
  complianceLicenses,
  deposits,
  exchangeOrders,
  kycSubmissions,
  platformSettings,
  profitEntries,
  referralClaims,
  referralRewards,
  supportMessages,
  supportTickets,
  supportedAssets,
  users,
  withdrawals,
} from '../db/schema.ts';
import { ensureDefaultsSeeded } from '../db/seed.ts';
import { signTelegramSessionToken, verifyTelegramInitData } from '../lib/telegram-auth.ts';
import {
  generateReferralCode,
  isConfiguredAdmin,
  requireAdmin,
  requireAuth,
  type AuthRequest,
} from '../middleware/auth.ts';
import {
  extractTxHash,
  validateTxHash,
  validateWalletAddress,
  verifyDepositOnChain,
} from '../services/blockchain.ts';
import {
  getPlatformSettingsMap,
  getUserPortfolioLedger,
  maybeCreditFirstDepositBonus,
  maybeCreditReferralForSignup,
  recordAuditLog,
} from '../services/portfolio.ts';

export const apiRouter = Router();

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const sanitized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${sanitized.replace(/"/g, '""')}"`;
}

function maskParticipantName(
  fullName: string | null,
  username: string | null,
  userId: number,
): string {
  const source = (fullName || username || '').trim();
  if (!source) return `Member #${userId}`;
  const firstToken = source.split(/\s+/)[0] || source;
  if (firstToken.length <= 2) return `${firstToken[0]}***`;
  return `${firstToken.slice(0, 2)}***`;
}

async function processDueKycAutoApprovals(userId?: number): Promise<void> {
  try {
    const now = new Date();
    const condition = userId
      ? and(
          eq(kycSubmissions.userId, userId),
          eq(kycSubmissions.status, 'pending'),
          lte(kycSubmissions.autoApproveAt, now),
        )
      : and(eq(kycSubmissions.status, 'pending'), lte(kycSubmissions.autoApproveAt, now));

    const dueRows = await db.select().from(kycSubmissions).where(condition);
    for (const sub of dueRows) {
      if (!sub.autoApproveAt) continue;
      const [updated] = await db
        .update(kycSubmissions)
        .set({
          status: 'verified',
          reviewerNotes: 'Automated identity document verification completed',
          reviewedAt: now,
        })
        .where(and(eq(kycSubmissions.id, sub.id), eq(kycSubmissions.status, 'pending')))
        .returning();

      if (updated) {
        await db
          .update(users)
          .set({ kycStatus: 'verified', updatedAt: now })
          .where(eq(users.id, sub.userId));

        await recordAuditLog({
          actorUserId: sub.userId,
          action: 'KYC_AUTO_VERIFIED',
          targetType: 'kyc_submission',
          targetId: sub.id,
          details: {
            documentType: sub.documentType,
            scheduledFor: sub.autoApproveAt.toISOString(),
          },
        });
      }
    }
  } catch (error) {
    console.error('Automated KYC check failed:', error);
  }
}

async function recheckPendingDepositsForUser(userId: number): Promise<void> {
  try {
    const pendingRows = await db
      .select()
      .from(deposits)
      .where(and(eq(deposits.userId, userId), eq(deposits.status, 'pending')))
      .orderBy(desc(deposits.createdAt))
      .limit(5);

    if (pendingRows.length === 0) return;

    const assetRows = await db.select().from(supportedAssets);
    await Promise.all(
      pendingRows.map(async (dep) => {
        const asset = assetRows.find(
          (a) => a.symbol === dep.assetSymbol && a.network === dep.network,
        );
        if (!asset) return;

        const chainCheck = await verifyDepositOnChain({
          network: asset.network,
          txHash: dep.txHash,
          contractAddress: asset.contractAddress,
          depositAddress: dep.depositAddress,
          tokenDecimals: asset.tokenDecimals,
          requiredConfirmations: asset.requiredConfirmations,
        });

        const isConfirmed = Boolean(
          chainCheck.verified &&
            chainCheck.amount !== null &&
            Number(chainCheck.amount) >= Number(asset.minDeposit),
        );

        if (
          isConfirmed ||
          chainCheck.confirmations > dep.confirmations ||
          (chainCheck.amount && Number(dep.submittedAmount) === 0)
        ) {
          await db
            .update(deposits)
            .set({
              submittedAmount:
                Number(dep.submittedAmount) === 0 && chainCheck.amount
                  ? Number(chainCheck.amount).toFixed(6)
                  : dep.submittedAmount,
              verifiedAmount: isConfirmed ? chainCheck.amount : dep.verifiedAmount,
              fromAddress: chainCheck.fromAddress ?? dep.fromAddress,
              blockNumber: chainCheck.blockNumber ?? dep.blockNumber,
              confirmations: Math.max(dep.confirmations, chainCheck.confirmations),
              status: isConfirmed ? 'confirmed' : 'pending',
              verificationSource: chainCheck.source,
              verificationNotes: chainCheck.reason,
              verifiedAt: isConfirmed ? new Date() : dep.verifiedAt,
            })
            .where(and(eq(deposits.id, dep.id), eq(deposits.status, 'pending')));

          if (isConfirmed) {
            await db
              .update(users)
              .set({ investmentStatus: 'active', updatedAt: new Date() })
              .where(eq(users.id, dep.userId));
            await maybeCreditReferralForDeposit(dep.userId, dep.id, Number(chainCheck.amount));
            await maybeCreditFirstDepositBonus(dep.userId, dep.id, Number(chainCheck.amount));
          }
        }
      }),
    );
  } catch (error) {
    console.error('Background pending deposit scan failed:', error);
  }
}

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

// Public anonymized feed of real verified deposits and completed withdrawals (never fabricated)
apiRouter.get('/activity/feed', async (_req: Request, res: Response) => {
  try {
    const [recentDeposits, recentWithdrawals] = await Promise.all([
      db
        .select({
          id: deposits.id,
          userId: deposits.userId,
          assetSymbol: deposits.assetSymbol,
          network: deposits.network,
          amount: deposits.verifiedAmount,
          submittedAmount: deposits.submittedAmount,
          createdAt: deposits.verifiedAt,
          fullName: users.fullName,
          username: users.username,
        })
        .from(deposits)
        .innerJoin(users, eq(deposits.userId, users.id))
        .where(eq(deposits.status, 'confirmed'))
        .orderBy(desc(deposits.verifiedAt))
        .limit(12),
      db
        .select({
          id: withdrawals.id,
          userId: withdrawals.userId,
          assetSymbol: withdrawals.assetSymbol,
          network: withdrawals.network,
          amount: withdrawals.amount,
          createdAt: withdrawals.reviewedAt,
          fullName: users.fullName,
          username: users.username,
        })
        .from(withdrawals)
        .innerJoin(users, eq(withdrawals.userId, users.id))
        .where(eq(withdrawals.status, 'completed'))
        .orderBy(desc(withdrawals.reviewedAt))
        .limit(12),
    ]);

    const feed = [
      ...recentDeposits.map((d) => ({
        id: `dep-${d.id}`,
        type: 'deposit' as const,
        memberLabel: maskParticipantName(d.fullName, d.username, d.userId),
        assetSymbol: d.assetSymbol,
        network: d.network,
        amount: Number(d.amount ?? d.submittedAmount ?? 0),
        timestamp: (d.createdAt ?? new Date()).toISOString(),
      })),
      ...recentWithdrawals.map((w) => ({
        id: `wd-${w.id}`,
        type: 'withdrawal' as const,
        memberLabel: maskParticipantName(w.fullName, w.username, w.userId),
        assetSymbol: w.assetSymbol,
        network: w.network,
        amount: Number(w.amount ?? 0),
        timestamp: (w.createdAt ?? new Date()).toISOString(),
      })),
    ]
      .filter((item) => item.amount > 0)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 16);

    res.json({ items: feed });
  } catch (error) {
    console.error('Activity feed load failed:', error);
    res.json({ items: [] });
  }
});

// Telegram Mini App InitData Cryptographic Authentication
apiRouter.post('/auth/telegram', async (req: Request, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const { initData, referralCode } = req.body as { initData?: string; referralCode?: string };
    if (!initData || typeof initData !== 'string') {
      res.status(400).json({ error: 'Missing Telegram initData payload' });
      return;
    }

    const verified = verifyTelegramInitData(initData);
    const tgUid = `tg:${verified.id}`;
    const fullName = [verified.firstName, verified.lastName].filter(Boolean).join(' ') || null;
    const isAdmin = isConfiguredAdmin(null, verified.id);

    const existing = await db.select().from(users).where(eq(users.uid, tgUid)).limit(1);
    let userRecord = existing[0];

    if (!userRecord) {
      let referredByUserId: number | null = null;
      const candidateRef = (verified.startParam || referralCode || '').trim().toUpperCase();
      if (candidateRef) {
        const refRows = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.referralCode, candidateRef))
          .limit(1);
        if (refRows.length > 0) {
          referredByUserId = refRows[0].id;
        }
      }

      const [inserted] = await db
        .insert(users)
        .values({
          uid: tgUid,
          telegramId: verified.id,
          username: verified.username,
          fullName,
          role: isAdmin ? 'admin' : 'user',
          language: ['fa', 'ar', 'hi', 'hy'].includes(verified.languageCode ?? '')
            ? (verified.languageCode as string)
            : 'en',
          referralCode: generateReferralCode(tgUid),
          referredByUserId,
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            username: verified.username,
            fullName,
            updatedAt: new Date(),
          },
        })
        .returning();
      userRecord = inserted;
      if (referredByUserId && userRecord.referredByUserId === referredByUserId) {
        await maybeCreditReferralForSignup(referredByUserId, userRecord.id);
      }
    } else {
      const [updated] = await db
        .update(users)
        .set({
          username: verified.username ?? userRecord.username,
          fullName: fullName ?? userRecord.fullName,
          role: isAdmin ? 'admin' : userRecord.role,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userRecord.id))
        .returning();
      userRecord = updated;
    }

    if (userRecord.accountStatus === 'restricted') {
      res.status(403).json({ error: 'Account access is restricted' });
      return;
    }

    const token = signTelegramSessionToken(userRecord.uid, verified.id);
    res.json({ token, user: userRecord });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Telegram authentication failed';
    const status = message === 'TELEGRAM_BOT_TOKEN_NOT_CONFIGURED' ? 503 : 401;
    res.status(status).json({ error: message });
  }
});

// Active supported currencies and networks
apiRouter.get('/assets', async (_req: Request, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const rows = await db
      .select()
      .from(supportedAssets)
      .where(eq(supportedAssets.isActive, true));
    res.json({ assets: rows });
  } catch (error) {
    console.error('Failed to fetch assets:', error);
    res.status(500).json({ error: 'Failed to load supported assets' });
  }
});

// Authenticated session & profile sync
apiRouter.get('/auth/session', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    res.json({ user: req.dbUser });
  } catch (error) {
    console.error('Session load failed:', error);
    res.status(500).json({ error: 'Failed to load session' });
  }
});

apiRouter.patch('/user/preferences', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { language, telegramId, username } = req.body as {
      language?: string;
      telegramId?: string;
      username?: string;
    };
    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (language === 'en' || language === 'fa' || language === 'ar' || language === 'hi' || language === 'hy') {
      updates.language = language;
    }
    if (typeof username === 'string' && username.trim().length <= 64) {
      updates.username = username.trim().replace(/^@/, '') || null;
    }
    if (typeof telegramId === 'string' && /^\d{4,20}$/.test(telegramId.trim())) {
      updates.telegramId = telegramId.trim();
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, req.dbUser!.id))
      .returning();

    res.json({ user: updated });
  } catch (error) {
    console.error('Preferences update failed:', error);
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

// Complete portfolio ledger for authenticated user (auto-processes due KYC & pending chain deposits)
apiRouter.get('/portfolio', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    await Promise.all([
      processDueKycAutoApprovals(req.dbUser!.id),
      recheckPendingDepositsForUser(req.dbUser!.id),
    ]);
    const [freshUserRows, ledger] = await Promise.all([
      db.select().from(users).where(eq(users.id, req.dbUser!.id)).limit(1),
      getUserPortfolioLedger(req.dbUser!.id),
    ]);
    res.json({
      user: freshUserRows[0] ?? req.dbUser,
      ...ledger,
    });
  } catch (error) {
    console.error('Portfolio fetch error:', error);
    res.status(500).json({ error: 'Failed to load portfolio data' });
  }
});

// Submit a crypto deposit transaction hash (or explorer URL) for automatic on-chain verification
apiRouter.post('/deposits', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const { assetSymbol, network, txHash, submittedAmount } = req.body as {
      assetSymbol?: string;
      network?: string;
      txHash?: string;
      submittedAmount?: number | string;
    };

    if (!assetSymbol || !network || !txHash) {
      res.status(400).json({ error: 'Asset, network, and transaction ID are required' });
      return;
    }

    const cleanTxHash = extractTxHash(network, txHash);
    if (!validateTxHash(network, cleanTxHash)) {
      res.status(400).json({ error: 'Invalid transaction hash or explorer link for selected network' });
      return;
    }

    const hasExplicitAmount =
      submittedAmount !== undefined &&
      submittedAmount !== null &&
      String(submittedAmount).trim() !== '';
    const parsedSubmitted = hasExplicitAmount ? Number(submittedAmount) : 0;
    if (hasExplicitAmount && (!Number.isFinite(parsedSubmitted) || parsedSubmitted <= 0)) {
      res.status(400).json({ error: 'Submitted amount must be a positive number' });
      return;
    }

    const assetRows = await db.select().from(supportedAssets).where(eq(supportedAssets.isActive, true));
    const matchedAsset = assetRows.find(
      (a) => a.symbol === assetSymbol && a.network === network,
    );

    if (!matchedAsset) {
      res.status(404).json({ error: 'Selected cryptocurrency and network is not active' });
      return;
    }

    if (hasExplicitAmount && parsedSubmitted < Number(matchedAsset.minDeposit)) {
      res.status(400).json({
        error: `Minimum deposit for ${matchedAsset.symbol} (${matchedAsset.network}) is ${matchedAsset.minDeposit}`,
      });
      return;
    }

    const duplicate = await db
      .select({ id: deposits.id })
      .from(deposits)
      .where(eq(deposits.txHash, cleanTxHash))
      .limit(1);

    if (duplicate.length > 0) {
      res.status(409).json({ error: 'This transaction ID has already been submitted' });
      return;
    }

    // Query blockchain RPC / TronGrid (automatically verifies & reads exact amount with zero manual approval)
    const chainCheck = await verifyDepositOnChain({
      network: matchedAsset.network,
      txHash: cleanTxHash,
      contractAddress: matchedAsset.contractAddress,
      depositAddress: matchedAsset.depositAddress,
      tokenDecimals: matchedAsset.tokenDecimals,
      requiredConfirmations: matchedAsset.requiredConfirmations,
    });

    if (
      chainCheck.amount !== null &&
      Number(chainCheck.amount) > 0 &&
      Number(chainCheck.amount) < Number(matchedAsset.minDeposit)
    ) {
      res.status(400).json({
        error: `On-chain transfer amount (${chainCheck.amount} ${matchedAsset.symbol}) is below minimum deposit (${matchedAsset.minDeposit})`,
      });
      return;
    }

    const isConfirmedOnChain = Boolean(
      chainCheck.verified &&
        chainCheck.amount !== null &&
        Number(chainCheck.amount) >= Number(matchedAsset.minDeposit),
    );

    const effectiveSubmitted =
      hasExplicitAmount && parsedSubmitted > 0
        ? parsedSubmitted
        : chainCheck.amount !== null
          ? Number(chainCheck.amount)
          : 0;

    const [created] = await db
      .insert(deposits)
      .values({
        userId: req.dbUser!.id,
        assetSymbol: matchedAsset.symbol,
        network: matchedAsset.network,
        txHash: cleanTxHash,
        submittedAmount: effectiveSubmitted.toFixed(6),
        verifiedAmount: isConfirmedOnChain ? chainCheck.amount : null,
        depositAddress: matchedAsset.depositAddress,
        fromAddress: chainCheck.fromAddress,
        blockNumber: chainCheck.blockNumber,
        confirmations: chainCheck.confirmations,
        status: isConfirmedOnChain ? 'confirmed' : 'pending',
        verificationSource: chainCheck.source,
        verificationNotes: chainCheck.reason,
        verifiedAt: isConfirmedOnChain ? new Date() : null,
      })
      .returning();

    if (isConfirmedOnChain) {
      await db
        .update(users)
        .set({ investmentStatus: 'active', updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id));
      await maybeCreditReferralForDeposit(req.dbUser!.id, created.id, Number(chainCheck.amount));
      await maybeCreditFirstDepositBonus(req.dbUser!.id, created.id, Number(chainCheck.amount));
    }

    res.status(201).json({ deposit: created, chainVerification: chainCheck });
  } catch (error) {
    console.error('Deposit submission error:', error);
    res.status(500).json({ error: 'Failed to submit deposit' });
  }
});

// Re-check a pending deposit on-chain
apiRouter.post('/deposits/:id/recheck', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const depId = Number(req.params['id']);
    if (!Number.isInteger(depId)) {
      res.status(400).json({ error: 'Invalid deposit ID' });
      return;
    }

    const depRows = await db.select().from(deposits).where(eq(deposits.id, depId)).limit(1);
    const dep = depRows[0];
    if (!dep || (dep.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin')) {
      res.status(404).json({ error: 'Deposit not found' });
      return;
    }

    if (dep.status !== 'pending') {
      res.json({ deposit: dep });
      return;
    }

    const assetRows = await db.select().from(supportedAssets);
    const asset = assetRows.find((a) => a.symbol === dep.assetSymbol && a.network === dep.network);
    if (!asset) {
      res.status(404).json({ error: 'Asset configuration not found' });
      return;
    }

    const chainCheck = await verifyDepositOnChain({
      network: asset.network,
      txHash: dep.txHash,
      contractAddress: asset.contractAddress,
      depositAddress: dep.depositAddress,
      tokenDecimals: asset.tokenDecimals,
      requiredConfirmations: asset.requiredConfirmations,
    });

    const isConfirmed = Boolean(
      chainCheck.verified && chainCheck.amount !== null && Number(chainCheck.amount) >= Number(asset.minDeposit),
    );

    const [updated] = await db
      .update(deposits)
      .set({
        verifiedAmount: isConfirmed ? chainCheck.amount : dep.verifiedAmount,
        fromAddress: chainCheck.fromAddress ?? dep.fromAddress,
        blockNumber: chainCheck.blockNumber ?? dep.blockNumber,
        confirmations: chainCheck.confirmations,
        status: isConfirmed ? 'confirmed' : 'pending',
        verificationSource: chainCheck.source,
        verificationNotes: chainCheck.reason,
        verifiedAt: isConfirmed ? new Date() : null,
      })
      .where(eq(deposits.id, dep.id))
      .returning();

    if (isConfirmed) {
      await db
        .update(users)
        .set({ investmentStatus: 'active', updatedAt: new Date() })
        .where(eq(users.id, dep.userId));
      await maybeCreditReferralForDeposit(dep.userId, dep.id, Number(chainCheck.amount));
      await maybeCreditFirstDepositBonus(dep.userId, dep.id, Number(chainCheck.amount));
    }

    res.json({ deposit: updated, chainVerification: chainCheck });
  } catch (error) {
    console.error('Deposit recheck failed:', error);
    res.status(500).json({ error: 'Failed to recheck deposit on-chain' });
  }
});

// Submit withdrawal request with server-side balance & address validation
apiRouter.post('/withdrawals', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const { assetSymbol, network, destinationAddress, amount } = req.body as {
      assetSymbol?: string;
      network?: string;
      destinationAddress?: string;
      amount?: number | string;
    };

    if (!assetSymbol || !network || !destinationAddress || !amount) {
      res.status(400).json({ error: 'All withdrawal fields are required' });
      return;
    }

    const cleanDest = destinationAddress.trim();
    if (!validateWalletAddress(network, cleanDest)) {
      res.status(400).json({ error: 'Invalid destination wallet address for selected network' });
      return;
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      res.status(400).json({ error: 'Withdrawal amount must be positive' });
      return;
    }

    const assetRows = await db.select().from(supportedAssets).where(eq(supportedAssets.isActive, true));
    const asset = assetRows.find((a) => a.symbol === assetSymbol && a.network === network);
    if (!asset) {
      res.status(404).json({ error: 'Selected cryptocurrency and network is not active' });
      return;
    }

    const minWd = Number(asset.minWithdrawal);
    const fee = Number(asset.withdrawalFee);

    if (parsedAmount < minWd) {
      res.status(400).json({ error: `Minimum withdrawal is ${minWd} ${asset.symbol}` });
      return;
    }

    if (parsedAmount <= fee) {
      res.status(400).json({ error: 'Withdrawal amount must exceed network fee' });
      return;
    }

    const ledger = await getUserPortfolioLedger(req.dbUser!.id);
    if (parsedAmount > ledger.summary.availableBalance) {
      const lockMsg =
        ledger.summary.lockedBalance > 0 && ledger.summary.nextUnlockAt
          ? ` (${ledger.summary.lockedBalance.toFixed(2)} USD is under the 48-hour settlement lock-up until ${ledger.summary.nextUnlockAt})`
          : '';
      res.status(400).json({
        error: `Insufficient unlocked balance (${ledger.summary.availableBalance.toFixed(2)} USD available)${lockMsg}`,
      });
      return;
    }

    const netAmount = Number((parsedAmount - fee).toFixed(6));

    const [created] = await db
      .insert(withdrawals)
      .values({
        userId: req.dbUser!.id,
        assetSymbol: asset.symbol,
        network: asset.network,
        destinationAddress: cleanDest,
        amount: parsedAmount.toFixed(6),
        networkFee: fee.toFixed(6),
        netAmount: netAmount.toFixed(6),
        status: 'pending',
      })
      .returning();

    res.status(201).json({ withdrawal: created });
  } catch (error) {
    console.error('Withdrawal request error:', error);
    res.status(500).json({ error: 'Failed to create withdrawal request' });
  }
});

// Referral stats, $5 signup bonuses & $100+ claim history
apiRouter.get('/referrals', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const [invitedUsers, rewards, claims, settings] = await Promise.all([
      db
        .select({
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.referredByUserId, req.dbUser!.id))
        .orderBy(desc(users.createdAt)),
      db
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.referrerUserId, req.dbUser!.id))
        .orderBy(desc(referralRewards.createdAt)),
      db
        .select()
        .from(referralClaims)
        .where(eq(referralClaims.userId, req.dbUser!.id))
        .orderBy(desc(referralClaims.createdAt)),
      getPlatformSettingsMap(),
    ]);

    const totalEarned = rewards
      .filter((r) => r.status === 'credited')
      .reduce((sum, r) => sum + Number(r.rewardAmount), 0);

    const approvedEarned = claims
      .filter((c) => c.status === 'approved')
      .reduce((sum, c) => sum + Number(c.amount), 0);

    const pendingClaimAmount = claims
      .filter((c) => c.status === 'pending')
      .reduce((sum, c) => sum + Number(c.amount), 0);

    const unclaimedEarned = Math.max(0, totalEarned - approvedEarned - pendingClaimAmount);
    const signupBonus = Number(settings['referral_signup_bonus'] ?? '5');
    const withdrawMin = Number(settings['referral_withdraw_min'] ?? '100');

    res.json({
      referralCode: req.dbUser!.referralCode,
      referralEnabled: settings['referral_enabled'] === 'true',
      commissionRate: Number(settings['referral_commission_rate'] ?? '0.05'),
      signupBonus,
      withdrawMin,
      invitedCount: invitedUsers.length,
      invitedUsers,
      totalEarned: Number(totalEarned.toFixed(2)),
      approvedEarned: Number(approvedEarned.toFixed(2)),
      pendingClaimAmount: Number(pendingClaimAmount.toFixed(2)),
      unclaimedEarned: Number(unclaimedEarned.toFixed(2)),
      rewards,
      claims,
    });
  } catch (error) {
    console.error('Referrals fetch error:', error);
    res.status(500).json({ error: 'Failed to load referral stats' });
  }
});

// Submit $100+ referral bonus claim for Admin approval before withdrawal
apiRouter.post('/referrals/claim', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const [rewards, claims, settings] = await Promise.all([
      db
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.referrerUserId, req.dbUser!.id)),
      db
        .select()
        .from(referralClaims)
        .where(eq(referralClaims.userId, req.dbUser!.id)),
      getPlatformSettingsMap(),
    ]);

    const withdrawMin = Number(settings['referral_withdraw_min'] ?? '100');
    const totalEarned = rewards
      .filter((r) => r.status === 'credited')
      .reduce((sum, r) => sum + Number(r.rewardAmount), 0);

    const reservedOrApproved = claims
      .filter((c) => c.status === 'approved' || c.status === 'pending')
      .reduce((sum, c) => sum + Number(c.amount), 0);

    const claimable = Number(Math.max(0, totalEarned - reservedOrApproved).toFixed(2));
    if (claimable < withdrawMin) {
      res.status(400).json({
        error: `Referral rewards must reach at least $${withdrawMin.toFixed(2)} before submitting for admin approval (current unclaimed: $${claimable.toFixed(2)})`,
      });
      return;
    }

    const [created] = await db
      .insert(referralClaims)
      .values({
        userId: req.dbUser!.id,
        amount: claimable.toFixed(6),
        status: 'pending',
      })
      .returning();

    res.status(201).json({ claim: created });
  } catch (error) {
    console.error('Referral claim submission failed:', error);
    res.status(500).json({ error: 'Failed to submit referral claim' });
  }
});

// Iranian Rial (IRR) & Armenian Dram (AMD) exchange rates & payout config
apiRouter.get('/exchange/config', async (_req: Request, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const settings = await getPlatformSettingsMap();
    res.json({
      enabled: settings['irr_exchange_enabled'] === 'true',
      rateIrr: Number(settings['irr_exchange_rate'] ?? '685000'),
      feePct: Number(settings['irr_exchange_fee_pct'] ?? '0.01'),
      amdEnabled: settings['amd_exchange_enabled'] === 'true',
      rateAmd: Number(settings['amd_exchange_rate'] ?? '395'),
      amdFeePct: Number(settings['amd_exchange_fee_pct'] ?? '0.01'),
      firstDepositBonusEnabled: settings['first_deposit_bonus_enabled'] === 'true',
      firstDepositBonusMin: Number(settings['first_deposit_bonus_min'] ?? '300'),
      firstDepositBonusAmount: Number(settings['first_deposit_bonus_amount'] ?? '200'),
    });
  } catch (error) {
    console.error('Exchange config failed:', error);
    res.status(500).json({ error: 'Failed to load exchange configuration' });
  }
});

// Submit Crypto-to-IRR (Sheba) or Crypto-to-AMD (Dram Bank/Card/IBAN) exchange order
const handleFiatExchangeSubmit = async (req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const settings = await getPlatformSettingsMap();
    const { targetCurrency, fromAsset, usdAmount, destinationSheba, bankHolderName } =
      req.body as {
        targetCurrency?: string;
        fromAsset?: string;
        usdAmount?: number | string;
        destinationSheba?: string;
        bankHolderName?: string;
      };

    const fiat = (targetCurrency || 'IRR').trim().toUpperCase() === 'AMD' ? 'AMD' : 'IRR';
    if (fiat === 'IRR' && settings['irr_exchange_enabled'] !== 'true') {
      res.status(400).json({ error: 'IRR exchange settlement is currently disabled' });
      return;
    }
    if (fiat === 'AMD' && settings['amd_exchange_enabled'] !== 'true') {
      res.status(400).json({ error: 'Armenian Dram (AMD) exchange settlement is currently disabled' });
      return;
    }

    const asset = (fromAsset || 'USDT').trim().toUpperCase();
    if (asset !== 'USDT' && asset !== 'USDC') {
      res.status(400).json({ error: 'Supported assets for fiat exchange are USDT and USDC' });
      return;
    }

    const parsedAmount = Number(usdAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 10) {
      res.status(400).json({ error: 'Minimum fiat exchange amount is 10 USD' });
      return;
    }

    const cleanDest = (destinationSheba || '').replace(/\s+/g, '').toUpperCase();
    if (fiat === 'IRR') {
      if (!/^IR\d{24}$/.test(cleanDest)) {
        res.status(400).json({
          error: 'Invalid Iranian Sheba (IBAN) format. Must start with IR followed by 24 digits.',
        });
        return;
      }
    } else {
      if (!/^(AM[A-Z0-9]{18,30}|\d{12,20}|[A-Z0-9\-]{8,32})$/i.test(cleanDest)) {
        res.status(400).json({
          error: 'Invalid Armenian bank account, ArCa card, or AM IBAN format.',
        });
        return;
      }
    }

    const cleanHolder = (bankHolderName || '').trim();
    if (cleanHolder.length < 2 || cleanHolder.length > 80) {
      res.status(400).json({ error: 'Account holder full name is required (2-80 characters)' });
      return;
    }

    const ledger = await getUserPortfolioLedger(req.dbUser!.id);
    if (parsedAmount > ledger.summary.availableBalance) {
      const lockMsg =
        ledger.summary.lockedBalance > 0 && ledger.summary.nextUnlockAt
          ? ` (${ledger.summary.lockedBalance.toFixed(2)} USD is under the 48-hour settlement lock-up until ${ledger.summary.nextUnlockAt})`
          : '';
      res.status(400).json({
        error: `Insufficient unlocked balance (${ledger.summary.availableBalance.toFixed(2)} USD available)${lockMsg}`,
      });
      return;
    }

    const rate =
      fiat === 'AMD'
        ? Number(settings['amd_exchange_rate'] ?? '395')
        : Number(settings['irr_exchange_rate'] ?? '685000');
    const feePct =
      fiat === 'AMD'
        ? Number(settings['amd_exchange_fee_pct'] ?? '0.01')
        : Number(settings['irr_exchange_fee_pct'] ?? '0.01');
    const netFiatAmount = Math.floor(parsedAmount * (1 - feePct) * rate);

    const [created] = await db
      .insert(exchangeOrders)
      .values({
        userId: req.dbUser!.id,
        targetCurrency: fiat,
        fromAsset: asset,
        usdAmount: parsedAmount.toFixed(6),
        rateIrr: rate.toFixed(2),
        feePct: feePct.toFixed(4),
        netIrrAmount: String(netFiatAmount),
        destinationSheba: cleanDest,
        bankHolderName: cleanHolder,
        status: 'pending',
      })
      .returning();

    res.status(201).json({ order: created });
  } catch (error) {
    console.error('Fiat exchange submission error:', error);
    res.status(500).json({ error: 'Failed to submit exchange order' });
  }
};

apiRouter.post('/exchange/rial', requireAuth, handleFiatExchangeSubmit);
apiRouter.post('/exchange/fiat', requireAuth, handleFiatExchangeSubmit);

// Public active compliance & regulatory registry (empty unless real licenses added by admin)
apiRouter.get('/compliance', async (_req: Request, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(complianceLicenses)
      .where(eq(complianceLicenses.isActive, true))
      .orderBy(desc(complianceLicenses.createdAt));
    res.json({ licenses: rows });
  } catch (error) {
    console.error('Compliance fetch failed:', error);
    res.status(500).json({ error: 'Failed to load compliance registry' });
  }
});

// User Identity Verification (KYC: National ID Card or Passport, automated 5-10 min approval)
apiRouter.get('/kyc', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await processDueKycAutoApprovals(req.dbUser!.id);
    const [freshUserRows, rows] = await Promise.all([
      db.select().from(users).where(eq(users.id, req.dbUser!.id)).limit(1),
      db
        .select()
        .from(kycSubmissions)
        .where(eq(kycSubmissions.userId, req.dbUser!.id))
        .orderBy(desc(kycSubmissions.createdAt))
        .limit(1),
    ]);
    res.json({
      kycStatus: freshUserRows[0]?.kycStatus ?? 'unverified',
      submission: rows[0] ?? null,
    });
  } catch (error) {
    console.error('KYC fetch failed:', error);
    res.status(500).json({ error: 'Failed to load identity verification status' });
  }
});

apiRouter.post('/kyc', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const {
      documentType,
      fullLegalName,
      documentNumber,
      nationality,
      dateOfBirth,
      frontImageData,
      selfieImageData,
    } = req.body as {
      documentType?: string;
      fullLegalName?: string;
      documentNumber?: string;
      nationality?: string;
      dateOfBirth?: string;
      frontImageData?: string;
      selfieImageData?: string;
    };

    if (documentType !== 'national_id' && documentType !== 'passport') {
      res.status(400).json({ error: 'Document type must be national_id or passport' });
      return;
    }

    if (!fullLegalName?.trim() || fullLegalName.trim().length < 2 || fullLegalName.trim().length > 100) {
      res.status(400).json({ error: 'Full legal name is required' });
      return;
    }

    const cleanDocNum = (documentNumber || '').trim();
    if (!/^[A-Za-z0-9\- ]{5,32}$/.test(cleanDocNum)) {
      res.status(400).json({ error: 'Valid National ID or Passport number (5-32 alphanumeric chars) is required' });
      return;
    }

    if (!nationality?.trim() || !dateOfBirth?.trim()) {
      res.status(400).json({ error: 'Nationality and date of birth are required' });
      return;
    }

    const imageDataRegex = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
    if (!frontImageData || !imageDataRegex.test(frontImageData) || frontImageData.length > 2_500_000) {
      res.status(400).json({ error: 'Valid ID document photo (JPEG/PNG/WEBP, max ~1.8MB) is required' });
      return;
    }

    if (selfieImageData && (!imageDataRegex.test(selfieImageData) || selfieImageData.length > 2_500_000)) {
      res.status(400).json({ error: 'Invalid selfie image format or size' });
      return;
    }

    // Randomized 5 to 10 minutes (300 to 600 seconds) automated verification window
    const delaySeconds = crypto.randomInt(300, 601);
    const autoApproveAt = new Date(Date.now() + delaySeconds * 1000);

    const [created] = await db
      .insert(kycSubmissions)
      .values({
        userId: req.dbUser!.id,
        documentType,
        fullLegalName: fullLegalName.trim(),
        documentNumber: cleanDocNum,
        nationality: nationality.trim(),
        dateOfBirth: dateOfBirth.trim(),
        frontImageData,
        selfieImageData: selfieImageData || null,
        status: 'pending',
        autoApproveAt,
      })
      .returning();

    await db
      .update(users)
      .set({ kycStatus: 'pending', updatedAt: new Date() })
      .where(eq(users.id, req.dbUser!.id));

    res.status(201).json({ submission: created, kycStatus: 'pending' });
  } catch (error) {
    console.error('KYC submission failed:', error);
    res.status(500).json({ error: 'Failed to submit identity verification' });
  }
});

// In-App User Support Tickets
apiRouter.get('/support/tickets', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const tickets = await db
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.userId, req.dbUser!.id))
      .orderBy(desc(supportTickets.updatedAt));

    const enriched = await Promise.all(
      tickets.map(async (t) => {
        const msgs = await db
          .select()
          .from(supportMessages)
          .where(eq(supportMessages.ticketId, t.id));
        return { ...t, messages: msgs };
      }),
    );

    res.json({ tickets: enriched });
  } catch (error) {
    console.error('Support tickets fetch failed:', error);
    res.status(500).json({ error: 'Failed to load support tickets' });
  }
});

apiRouter.post('/support/tickets', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { subject, category, message } = req.body as {
      subject?: string;
      category?: string;
      message?: string;
    };

    const cleanSubject = (subject || '').trim();
    const cleanMsg = (message || '').trim();
    const allowedCategories = new Set(['deposit', 'withdrawal', 'kyc', 'exchange', 'general']);
    const cleanCat = allowedCategories.has(category || '') ? (category as string) : 'general';

    if (cleanSubject.length < 3 || cleanSubject.length > 140) {
      res.status(400).json({ error: 'Subject must be between 3 and 140 characters' });
      return;
    }
    if (cleanMsg.length < 3 || cleanMsg.length > 2000) {
      res.status(400).json({ error: 'Message must be between 3 and 2000 characters' });
      return;
    }

    const [ticket] = await db
      .insert(supportTickets)
      .values({
        userId: req.dbUser!.id,
        subject: cleanSubject,
        category: cleanCat,
        status: 'open',
      })
      .returning();

    const [msg] = await db
      .insert(supportMessages)
      .values({
        ticketId: ticket.id,
        senderUserId: req.dbUser!.id,
        senderRole: 'user',
        message: cleanMsg,
      })
      .returning();

    res.status(201).json({ ticket: { ...ticket, messages: [msg] } });
  } catch (error) {
    console.error('Support ticket create failed:', error);
    res.status(500).json({ error: 'Failed to create support ticket' });
  }
});

apiRouter.post('/support/tickets/:id/messages', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const ticketId = Number(req.params['id']);
    const { message } = req.body as { message?: string };
    const cleanMsg = (message || '').trim();

    if (cleanMsg.length < 1 || cleanMsg.length > 2000) {
      res.status(400).json({ error: 'Message must be 1 to 2000 characters' });
      return;
    }

    const [ticket] = await db
      .select()
      .from(supportTickets)
      .where(eq(supportTickets.id, ticketId))
      .limit(1);

    if (!ticket || ticket.userId !== req.dbUser!.id) {
      res.status(404).json({ error: 'Support ticket not found' });
      return;
    }

    if (ticket.status === 'closed') {
      res.status(400).json({ error: 'Cannot reply to a closed ticket' });
      return;
    }

    const [msg] = await db
      .insert(supportMessages)
      .values({
        ticketId: ticket.id,
        senderUserId: req.dbUser!.id,
        senderRole: 'user',
        message: cleanMsg,
      })
      .returning();

    await db
      .update(supportTickets)
      .set({ status: 'open', updatedAt: new Date() })
      .where(eq(supportTickets.id, ticket.id));

    res.status(201).json({ message: msg });
  } catch (error) {
    console.error('Support message failed:', error);
    res.status(500).json({ error: 'Failed to send reply' });
  }
});

// ==================== ADMIN ROUTES (RBAC + AUDIT LOGGED) ====================

apiRouter.get('/admin/overview', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const [allUsers, allDeposits, allWithdrawals, allProfits, allAssets] = await Promise.all([
      db.select().from(users),
      db.select().from(deposits),
      db.select().from(withdrawals),
      db.select().from(profitEntries),
      db.select().from(supportedAssets),
    ]);

    const totalVerifiedDeposits = allDeposits
      .filter((d) => d.status === 'confirmed')
      .reduce((sum, d) => sum + Number(d.verifiedAmount ?? d.submittedAmount), 0);

    const pendingDepositsCount = allDeposits.filter((d) => d.status === 'pending').length;

    const totalCompletedWithdrawals = allWithdrawals
      .filter((w) => w.status === 'completed')
      .reduce((sum, w) => sum + Number(w.amount), 0);

    const pendingWithdrawalsCount = allWithdrawals.filter(
      (w) => w.status === 'pending' || w.status === 'processing',
    ).length;

    const totalRealizedProfit = allProfits
      .filter((p) => p.entryType === 'realized')
      .reduce((sum, p) => sum + Number(p.profitAmount), 0);

    res.json({
      analytics: {
        totalUsers: allUsers.length,
        activeInvestors: allUsers.filter((u) => u.investmentStatus === 'active').length,
        totalVerifiedDeposits: Number(totalVerifiedDeposits.toFixed(2)),
        totalCompletedWithdrawals: Number(totalCompletedWithdrawals.toFixed(2)),
        totalRealizedProfit: Number(totalRealizedProfit.toFixed(2)),
        pendingDepositsCount,
        pendingWithdrawalsCount,
        configuredAssetsCount: allAssets.filter((a) => !a.depositAddress.includes('CONFIGURE_') && !/^0x0+$/.test(a.depositAddress)).length,
      },
    });
  } catch (error) {
    console.error('Admin overview failed:', error);
    res.status(500).json({ error: 'Failed to load admin overview' });
  }
});

apiRouter.get('/admin/users', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const rows = q
      ? await db
          .select()
          .from(users)
          .where(
            or(
              ilike(users.telegramId, `%${q}%`),
              ilike(users.username, `%${q}%`),
              ilike(users.email, `%${q}%`),
              ilike(users.referralCode, `%${q}%`),
            ),
          )
          .orderBy(desc(users.createdAt))
      : await db.select().from(users).orderBy(desc(users.createdAt));

    const enriched = await Promise.all(
      rows.slice(0, 100).map(async (u) => {
        const ledger = await getUserPortfolioLedger(u.id);
        return {
          ...u,
          portfolio: ledger.summary,
        };
      }),
    );

    res.json({ users: enriched });
  } catch (error) {
    console.error('Admin users search failed:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

apiRouter.patch('/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = Number(req.params['id']);
    const { accountStatus, investmentStatus, role } = req.body as {
      accountStatus?: string;
      investmentStatus?: string;
      role?: string;
    };

    const updates: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (accountStatus === 'active' || accountStatus === 'restricted') {
      updates.accountStatus = accountStatus;
    }
    if (
      investmentStatus === 'active' ||
      investmentStatus === 'awaiting_deposit' ||
      investmentStatus === 'paused'
    ) {
      updates.investmentStatus = investmentStatus;
    }
    if (role === 'user' || role === 'admin') {
      updates.role = role;
    }

    const [updated] = await db.update(users).set(updates).where(eq(users.id, targetId)).returning();
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'UPDATE_USER_STATUS',
      targetType: 'user',
      targetId,
      details: updates as Record<string, unknown>,
      ipAddress: req.ip,
    });

    res.json({ user: updated });
  } catch (error) {
    console.error('Admin user update failed:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

apiRouter.get('/admin/deposits', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        deposit: deposits,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(deposits)
      .innerJoin(users, eq(deposits.userId, users.id))
      .orderBy(desc(deposits.createdAt));

    res.json({
      deposits: rows.map((r) => ({
        ...r.deposit,
        userTelegramId: r.userTelegramId,
        userUsername: r.userUsername,
        userEmail: r.userEmail,
      })),
    });
  } catch (error) {
    console.error('Admin deposits fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch deposits' });
  }
});

apiRouter.post('/admin/deposits/:id/verify', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const depId = Number(req.params['id']);
    const { action, verifiedAmount, notes } = req.body as {
      action: 'onchain_check' | 'confirm' | 'reject';
      verifiedAmount?: number | string;
      notes?: string;
    };

    const depRows = await db.select().from(deposits).where(eq(deposits.id, depId)).limit(1);
    const dep = depRows[0];
    if (!dep) {
      res.status(404).json({ error: 'Deposit not found' });
      return;
    }

    if (action === 'onchain_check') {
      const assetRows = await db.select().from(supportedAssets);
      const asset = assetRows.find((a) => a.symbol === dep.assetSymbol && a.network === dep.network);
      if (!asset) {
        res.status(404).json({ error: 'Supported asset config not found' });
        return;
      }

      const chainCheck = await verifyDepositOnChain({
        network: asset.network,
        txHash: dep.txHash,
        contractAddress: asset.contractAddress,
        depositAddress: dep.depositAddress,
        tokenDecimals: asset.tokenDecimals,
        requiredConfirmations: asset.requiredConfirmations,
      });

      const isConfirmed = Boolean(chainCheck.verified && chainCheck.amount !== null);
      const [updated] = await db
        .update(deposits)
        .set({
          verifiedAmount: isConfirmed ? chainCheck.amount : dep.verifiedAmount,
          fromAddress: chainCheck.fromAddress ?? dep.fromAddress,
          blockNumber: chainCheck.blockNumber ?? dep.blockNumber,
          confirmations: chainCheck.confirmations,
          status: isConfirmed ? 'confirmed' : dep.status,
          verificationSource: chainCheck.source,
          verificationNotes: chainCheck.reason,
          verifiedByUserId: isConfirmed ? req.dbUser!.id : dep.verifiedByUserId,
          verifiedAt: isConfirmed ? new Date() : dep.verifiedAt,
        })
        .where(eq(deposits.id, dep.id))
        .returning();

      if (isConfirmed && dep.status !== 'confirmed') {
        await db
          .update(users)
          .set({ investmentStatus: 'active', updatedAt: new Date() })
          .where(eq(users.id, dep.userId));
        await maybeCreditReferralForDeposit(dep.userId, dep.id, Number(chainCheck.amount));
        await maybeCreditFirstDepositBonus(dep.userId, dep.id, Number(chainCheck.amount));
      }

      await recordAuditLog({
        actorUserId: req.dbUser!.id,
        action: 'ONCHAIN_VERIFY_DEPOSIT',
        targetType: 'deposit',
        targetId: dep.id,
        details: { chainCheck },
        ipAddress: req.ip,
      });

      res.json({ deposit: updated, chainVerification: chainCheck });
      return;
    }

    if (action === 'confirm') {
      const amountNum = Number(verifiedAmount ?? dep.verifiedAmount ?? dep.submittedAmount);
      if (!Number.isFinite(amountNum) || amountNum <= 0) {
        res.status(400).json({ error: 'Verified amount must be a positive number' });
        return;
      }

      const [updated] = await db
        .update(deposits)
        .set({
          verifiedAmount: amountNum.toFixed(6),
          status: 'confirmed',
          verificationSource: 'admin_verified',
          verificationNotes: notes?.trim() || 'Confirmed by administrator after blockchain inspection',
          verifiedByUserId: req.dbUser!.id,
          verifiedAt: new Date(),
        })
        .where(eq(deposits.id, dep.id))
        .returning();

      if (dep.status !== 'confirmed') {
        await db
          .update(users)
          .set({ investmentStatus: 'active', updatedAt: new Date() })
          .where(eq(users.id, dep.userId));
        await maybeCreditReferralForDeposit(dep.userId, dep.id, amountNum);
        await maybeCreditFirstDepositBonus(dep.userId, dep.id, amountNum);
      }

      await recordAuditLog({
        actorUserId: req.dbUser!.id,
        action: 'ADMIN_CONFIRM_DEPOSIT',
        targetType: 'deposit',
        targetId: dep.id,
        details: { verifiedAmount: amountNum, notes: notes ?? '' },
        ipAddress: req.ip,
      });

      res.json({ deposit: updated });
      return;
    }

    if (action === 'reject') {
      const [updated] = await db
        .update(deposits)
        .set({
          status: 'rejected',
          verificationNotes: notes?.trim() || 'Rejected by administrator',
          verifiedByUserId: req.dbUser!.id,
          verifiedAt: new Date(),
        })
        .where(eq(deposits.id, dep.id))
        .returning();

      await recordAuditLog({
        actorUserId: req.dbUser!.id,
        action: 'ADMIN_REJECT_DEPOSIT',
        targetType: 'deposit',
        targetId: dep.id,
        details: { notes: notes ?? '' },
        ipAddress: req.ip,
      });

      res.json({ deposit: updated });
      return;
    }

    res.status(400).json({ error: 'Invalid verification action' });
  } catch (error) {
    console.error('Admin deposit verification failed:', error);
    res.status(500).json({ error: 'Failed to verify deposit' });
  }
});

apiRouter.get('/admin/withdrawals', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        withdrawal: withdrawals,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(withdrawals)
      .innerJoin(users, eq(withdrawals.userId, users.id))
      .orderBy(desc(withdrawals.createdAt));

    res.json({
      withdrawals: rows.map((r) => ({
        ...r.withdrawal,
        userTelegramId: r.userTelegramId,
        userUsername: r.userUsername,
        userEmail: r.userEmail,
      })),
    });
  } catch (error) {
    console.error('Admin withdrawals fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch withdrawals' });
  }
});

apiRouter.post('/admin/withdrawals/:id/review', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const wdId = Number(req.params['id']);
    const { status, txHash, adminNotes } = req.body as {
      status?: 'processing' | 'completed' | 'rejected';
      txHash?: string;
      adminNotes?: string;
    };

    if (status !== 'processing' && status !== 'completed' && status !== 'rejected') {
      res.status(400).json({ error: 'Invalid withdrawal status transition' });
      return;
    }

    const wdRows = await db.select().from(withdrawals).where(eq(withdrawals.id, wdId)).limit(1);
    const wd = wdRows[0];
    if (!wd) {
      res.status(404).json({ error: 'Withdrawal request not found' });
      return;
    }

    if (status === 'completed' && txHash && !validateTxHash(wd.network, txHash.trim())) {
      res.status(400).json({ error: 'Invalid payout transaction hash format' });
      return;
    }

    const [updated] = await db
      .update(withdrawals)
      .set({
        status,
        txHash: txHash?.trim() || wd.txHash,
        adminNotes: adminNotes?.trim() || wd.adminNotes,
        reviewedByUserId: req.dbUser!.id,
        reviewedAt: new Date(),
      })
      .where(eq(withdrawals.id, wd.id))
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: `WITHDRAWAL_${status.toUpperCase()}`,
      targetType: 'withdrawal',
      targetId: wd.id,
      details: { status, txHash: txHash ?? null, adminNotes: adminNotes ?? null },
      ipAddress: req.ip,
    });

    res.json({ withdrawal: updated });
  } catch (error) {
    console.error('Admin withdrawal review failed:', error);
    res.status(500).json({ error: 'Failed to review withdrawal' });
  }
});

// Record verified profit/loss accounting entry (never fabricated or auto-compounded)
apiRouter.post('/admin/profit-entries', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { userId, entryDate, entryType, profitAmount, strategyNote } = req.body as {
      userId?: number;
      entryDate?: string;
      entryType?: 'realized' | 'unrealized';
      profitAmount?: number | string;
      strategyNote?: string;
    };

    if (!userId || !entryDate || profitAmount === undefined) {
      res.status(400).json({ error: 'userId, entryDate, and profitAmount are required' });
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
      res.status(400).json({ error: 'entryDate must be YYYY-MM-DD' });
      return;
    }

    const parsedProfit = Number(profitAmount);
    if (!Number.isFinite(parsedProfit)) {
      res.status(400).json({ error: 'profitAmount must be numeric' });
      return;
    }

    const ledger = await getUserPortfolioLedger(Number(userId));
    const principalBasis = Math.max(0, ledger.summary.totalDeposits - ledger.summary.totalWithdrawals);
    if (principalBasis <= 0) {
      res.status(400).json({
        error: 'Cannot record profit entry for user with zero verified net principal',
      });
      return;
    }

    const returnPct = Number(((parsedProfit / principalBasis) * 100).toFixed(4));
    const [created] = await db
      .insert(profitEntries)
      .values({
        userId: Number(userId),
        entryDate,
        entryType: entryType === 'unrealized' ? 'unrealized' : 'realized',
        principalBasis: principalBasis.toFixed(6),
        profitAmount: parsedProfit.toFixed(6),
        returnPct: returnPct.toFixed(4),
        strategyNote: strategyNote?.trim() || 'Verified investment accounting entry',
        recordedByUserId: req.dbUser!.id,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'RECORD_PROFIT_ENTRY',
      targetType: 'profit_entry',
      targetId: created.id,
      details: {
        userId,
        entryDate,
        entryType: created.entryType,
        profitAmount: parsedProfit,
        principalBasis,
        returnPct,
      },
      ipAddress: req.ip,
    });

    res.status(201).json({ profitEntry: created });
  } catch (error) {
    console.error('Failed to record profit entry:', error);
    res.status(500).json({ error: 'Failed to record profit entry' });
  }
});

apiRouter.get('/admin/assets', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const rows = await db.select().from(supportedAssets);
    res.json({ assets: rows });
  } catch (error) {
    console.error('Admin assets fetch failed:', error);
    res.status(500).json({ error: 'Failed to load supported assets' });
  }
});

apiRouter.put('/admin/assets/:id', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const assetId = Number(req.params['id']);
    const {
      depositAddress,
      minDeposit,
      withdrawalFee,
      minWithdrawal,
      requiredConfirmations,
      isActive,
    } = req.body as {
      depositAddress?: string;
      minDeposit?: number | string;
      withdrawalFee?: number | string;
      minWithdrawal?: number | string;
      requiredConfirmations?: number;
      isActive?: boolean;
    };

    const existingRows = await db
      .select()
      .from(supportedAssets)
      .where(eq(supportedAssets.id, assetId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }

    if (depositAddress !== undefined && !validateWalletAddress(existing.network, depositAddress)) {
      res.status(400).json({ error: `Invalid wallet address format for ${existing.network}` });
      return;
    }

    const [updated] = await db
      .update(supportedAssets)
      .set({
        depositAddress: depositAddress?.trim() ?? existing.depositAddress,
        minDeposit: minDeposit !== undefined ? String(Number(minDeposit)) : existing.minDeposit,
        withdrawalFee:
          withdrawalFee !== undefined ? String(Number(withdrawalFee)) : existing.withdrawalFee,
        minWithdrawal:
          minWithdrawal !== undefined ? String(Number(minWithdrawal)) : existing.minWithdrawal,
        requiredConfirmations:
          requiredConfirmations !== undefined
            ? Number(requiredConfirmations)
            : existing.requiredConfirmations,
        isActive: isActive !== undefined ? Boolean(isActive) : existing.isActive,
        updatedAt: new Date(),
      })
      .where(eq(supportedAssets.id, assetId))
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'UPDATE_ASSET_CONFIG',
      targetType: 'supported_asset',
      targetId: assetId,
      details: {
        symbol: existing.symbol,
        network: existing.network,
        depositAddress: updated.depositAddress,
        isActive: updated.isActive,
      },
      ipAddress: req.ip,
    });

    res.json({ asset: updated });
  } catch (error) {
    console.error('Admin asset update failed:', error);
    res.status(500).json({ error: 'Failed to update asset configuration' });
  }
});

apiRouter.post('/admin/assets', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const {
      symbol,
      network,
      networkLabel,
      contractAddress,
      tokenDecimals,
      depositAddress,
      minDeposit,
      withdrawalFee,
      minWithdrawal,
      requiredConfirmations,
    } = req.body as {
      symbol?: string;
      network?: string;
      networkLabel?: string;
      contractAddress?: string;
      tokenDecimals?: number;
      depositAddress?: string;
      minDeposit?: number | string;
      withdrawalFee?: number | string;
      minWithdrawal?: number | string;
      requiredConfirmations?: number;
    };

    if (!symbol || !network || !networkLabel || !contractAddress || !depositAddress) {
      res.status(400).json({ error: 'Symbol, network, label, contract address, and deposit address are required' });
      return;
    }

    if (!validateWalletAddress(network, depositAddress)) {
      res.status(400).json({ error: 'Invalid deposit wallet address for selected network' });
      return;
    }

    const [created] = await db
      .insert(supportedAssets)
      .values({
        symbol: symbol.trim().toUpperCase(),
        network: network.trim().toUpperCase(),
        networkLabel: networkLabel.trim(),
        contractAddress: contractAddress.trim(),
        tokenDecimals: Number(tokenDecimals ?? 6),
        depositAddress: depositAddress.trim(),
        minDeposit: String(Number(minDeposit ?? 20)),
        withdrawalFee: String(Number(withdrawalFee ?? 1)),
        minWithdrawal: String(Number(minWithdrawal ?? 10)),
        requiredConfirmations: Number(requiredConfirmations ?? 12),
        isActive: true,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'CREATE_SUPPORTED_ASSET',
      targetType: 'supported_asset',
      targetId: created.id,
      details: { symbol: created.symbol, network: created.network },
      ipAddress: req.ip,
    });

    res.status(201).json({ asset: created });
  } catch (error) {
    console.error('Admin asset create failed:', error);
    res.status(500).json({ error: 'Failed to create supported asset' });
  }
});

apiRouter.get('/admin/settings', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    await ensureDefaultsSeeded();
    const settings = await getPlatformSettingsMap();
    res.json({ settings });
  } catch (error) {
    console.error('Admin settings fetch failed:', error);
    res.status(500).json({ error: 'Failed to load settings' });
  }
});

apiRouter.put('/admin/settings', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const {
      referralEnabled,
      referralCommissionRate,
      referralSignupBonus,
      referralWithdrawMin,
      irrExchangeEnabled,
      irrExchangeRate,
      irrExchangeFeePct,
      amdExchangeEnabled,
      amdExchangeRate,
      amdExchangeFeePct,
      firstDepositBonusEnabled,
      firstDepositBonusMin,
      firstDepositBonusAmount,
    } = req.body as {
      referralEnabled?: boolean;
      referralCommissionRate?: number | string;
      referralSignupBonus?: number | string;
      referralWithdrawMin?: number | string;
      irrExchangeEnabled?: boolean;
      irrExchangeRate?: number | string;
      irrExchangeFeePct?: number | string;
      amdExchangeEnabled?: boolean;
      amdExchangeRate?: number | string;
      amdExchangeFeePct?: number | string;
      firstDepositBonusEnabled?: boolean;
      firstDepositBonusMin?: number | string;
      firstDepositBonusAmount?: number | string;
    };

    const upsertSetting = async (key: string, value: string) => {
      await db
        .insert(platformSettings)
        .values({ key, value })
        .onConflictDoUpdate({
          target: platformSettings.key,
          set: { value, updatedAt: new Date() },
        });
    };

    if (referralEnabled !== undefined) {
      await upsertSetting('referral_enabled', String(Boolean(referralEnabled)));
    }

    if (referralCommissionRate !== undefined) {
      const rate = Number(referralCommissionRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 0.25) {
        res.status(400).json({ error: 'Commission rate must be between 0 and 0.25 (0% to 25%)' });
        return;
      }
      await upsertSetting('referral_commission_rate', rate.toFixed(4));
    }

    if (referralSignupBonus !== undefined) {
      const b = Number(referralSignupBonus);
      if (!Number.isFinite(b) || b < 0 || b > 100) {
        res.status(400).json({ error: 'Signup bonus must be between 0 and 100 USD' });
        return;
      }
      await upsertSetting('referral_signup_bonus', b.toFixed(2));
    }

    if (referralWithdrawMin !== undefined) {
      const m = Number(referralWithdrawMin);
      if (!Number.isFinite(m) || m < 10) {
        res.status(400).json({ error: 'Minimum referral threshold must be at least $10' });
        return;
      }
      await upsertSetting('referral_withdraw_min', m.toFixed(2));
    }

    if (irrExchangeEnabled !== undefined) {
      await upsertSetting('irr_exchange_enabled', String(Boolean(irrExchangeEnabled)));
    }
    if (irrExchangeRate !== undefined) {
      const r = Number(irrExchangeRate);
      if (!Number.isFinite(r) || r <= 0) {
        res.status(400).json({ error: 'IRR exchange rate must be positive' });
        return;
      }
      await upsertSetting('irr_exchange_rate', r.toFixed(2));
    }
    if (irrExchangeFeePct !== undefined) {
      const fee = Number(irrExchangeFeePct);
      if (!Number.isFinite(fee) || fee < 0 || fee > 0.1) {
        res.status(400).json({ error: 'Exchange fee must be between 0 and 0.10 (0% to 10%)' });
        return;
      }
      await upsertSetting('irr_exchange_fee_pct', fee.toFixed(4));
    }

    if (amdExchangeEnabled !== undefined) {
      await upsertSetting('amd_exchange_enabled', String(Boolean(amdExchangeEnabled)));
    }
    if (amdExchangeRate !== undefined) {
      const r = Number(amdExchangeRate);
      if (!Number.isFinite(r) || r <= 0) {
        res.status(400).json({ error: 'AMD exchange rate must be positive' });
        return;
      }
      await upsertSetting('amd_exchange_rate', r.toFixed(2));
    }
    if (amdExchangeFeePct !== undefined) {
      const fee = Number(amdExchangeFeePct);
      if (!Number.isFinite(fee) || fee < 0 || fee > 0.1) {
        res.status(400).json({ error: 'AMD fee must be between 0 and 0.10 (0% to 10%)' });
        return;
      }
      await upsertSetting('amd_exchange_fee_pct', fee.toFixed(4));
    }

    if (firstDepositBonusEnabled !== undefined) {
      await upsertSetting('first_deposit_bonus_enabled', String(Boolean(firstDepositBonusEnabled)));
    }
    if (firstDepositBonusMin !== undefined) {
      const minVal = Number(firstDepositBonusMin);
      if (!Number.isFinite(minVal) || minVal < 10) {
        res.status(400).json({ error: 'First deposit bonus minimum must be at least $10' });
        return;
      }
      await upsertSetting('first_deposit_bonus_min', minVal.toFixed(2));
    }
    if (firstDepositBonusAmount !== undefined) {
      const bonusVal = Number(firstDepositBonusAmount);
      if (!Number.isFinite(bonusVal) || bonusVal < 0 || bonusVal > 5000) {
        res.status(400).json({ error: 'First deposit bonus amount must be between 0 and 5,000 USD' });
        return;
      }
      await upsertSetting('first_deposit_bonus_amount', bonusVal.toFixed(2));
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'UPDATE_PLATFORM_SETTINGS',
      targetType: 'platform_settings',
      targetId: 'global',
      details: {
        referralEnabled,
        referralCommissionRate,
        referralSignupBonus,
        referralWithdrawMin,
        irrExchangeEnabled,
        irrExchangeRate,
        irrExchangeFeePct,
        amdExchangeEnabled,
        amdExchangeRate,
        amdExchangeFeePct,
        firstDepositBonusEnabled,
        firstDepositBonusMin,
        firstDepositBonusAmount,
      },
      ipAddress: req.ip,
    });

    const settings = await getPlatformSettingsMap();
    res.json({ settings });
  } catch (error) {
    console.error('Admin settings update failed:', error);
    res.status(500).json({ error: 'Failed to update settings' });
  }
});

// Admin Referral Bonus Claims Approval Queue ($100+ threshold)
apiRouter.get('/admin/referral-claims', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        claim: referralClaims,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(referralClaims)
      .innerJoin(users, eq(referralClaims.userId, users.id))
      .orderBy(desc(referralClaims.createdAt));

    res.json({
      claims: rows.map((r) => ({
        ...r.claim,
        userTelegramId: r.userTelegramId,
        userUsername: r.userUsername,
        userEmail: r.userEmail,
      })),
    });
  } catch (error) {
    console.error('Admin referral claims fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch referral claims' });
  }
});

apiRouter.post('/admin/referral-claims/:id/review', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const claimId = Number(req.params['id']);
    const { status, adminNotes } = req.body as {
      status?: 'approved' | 'rejected';
      adminNotes?: string;
    };

    if (status !== 'approved' && status !== 'rejected') {
      res.status(400).json({ error: 'Referral claim status must be approved or rejected' });
      return;
    }

    const [updated] = await db
      .update(referralClaims)
      .set({
        status,
        adminNotes: adminNotes?.trim() || null,
        reviewedByUserId: req.dbUser!.id,
        reviewedAt: new Date(),
      })
      .where(eq(referralClaims.id, claimId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Referral claim not found' });
      return;
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: `REFERRAL_CLAIM_${status.toUpperCase()}`,
      targetType: 'referral_claim',
      targetId: claimId,
      details: { userId: updated.userId, amount: updated.amount, adminNotes: adminNotes ?? null },
      ipAddress: req.ip,
    });

    res.json({ claim: updated });
  } catch (error) {
    console.error('Admin referral claim review failed:', error);
    res.status(500).json({ error: 'Failed to review referral claim' });
  }
});

// Admin Rial Exchange Orders Review
apiRouter.get('/admin/exchange-orders', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        order: exchangeOrders,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(exchangeOrders)
      .innerJoin(users, eq(exchangeOrders.userId, users.id))
      .orderBy(desc(exchangeOrders.createdAt));

    res.json({
      orders: rows.map((r) => ({
        ...r.order,
        userTelegramId: r.userTelegramId,
        userUsername: r.userUsername,
        userEmail: r.userEmail,
      })),
    });
  } catch (error) {
    console.error('Admin exchange orders fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch Rial exchange orders' });
  }
});

apiRouter.post('/admin/exchange-orders/:id/review', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = Number(req.params['id']);
    const { status, settlementRef, adminNotes } = req.body as {
      status?: 'processing' | 'completed' | 'rejected';
      settlementRef?: string;
      adminNotes?: string;
    };

    if (status !== 'processing' && status !== 'completed' && status !== 'rejected') {
      res.status(400).json({ error: 'Invalid exchange order status' });
      return;
    }

    const [updated] = await db
      .update(exchangeOrders)
      .set({
        status,
        settlementRef: settlementRef?.trim() || null,
        adminNotes: adminNotes?.trim() || null,
        reviewedByUserId: req.dbUser!.id,
        reviewedAt: new Date(),
      })
      .where(eq(exchangeOrders.id, orderId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Exchange order not found' });
      return;
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: `RIAL_EXCHANGE_${status.toUpperCase()}`,
      targetType: 'exchange_order',
      targetId: orderId,
      details: { status, settlementRef: settlementRef ?? null },
      ipAddress: req.ip,
    });

    res.json({ order: updated });
  } catch (error) {
    console.error('Admin exchange review failed:', error);
    res.status(500).json({ error: 'Failed to review Rial exchange order' });
  }
});

// Admin Verifiable Compliance & Licenses Registry
apiRouter.get('/admin/compliance', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select()
      .from(complianceLicenses)
      .orderBy(desc(complianceLicenses.createdAt));
    res.json({ licenses: rows });
  } catch (error) {
    console.error('Admin compliance fetch failed:', error);
    res.status(500).json({ error: 'Failed to load licenses' });
  }
});

apiRouter.post('/admin/compliance', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const { title, issuer, licenseNumber, jurisdiction, verificationUrl, issuedDate } =
      req.body as {
        title?: string;
        issuer?: string;
        licenseNumber?: string;
        jurisdiction?: string;
        verificationUrl?: string;
        issuedDate?: string;
      };

    if (!title?.trim() || !issuer?.trim() || !licenseNumber?.trim() || !jurisdiction?.trim()) {
      res.status(400).json({
        error: 'Title, issuer, license number, and jurisdiction are required',
      });
      return;
    }

    let safeUrl: string | null = null;
    if (verificationUrl && verificationUrl.trim().length > 0) {
      try {
        const parsed = new URL(verificationUrl.trim());
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          res.status(400).json({ error: 'Verification URL must start with https:// or http://' });
          return;
        }
        safeUrl = parsed.toString();
      } catch {
        res.status(400).json({ error: 'Invalid verification URL' });
        return;
      }
    }

    const [created] = await db
      .insert(complianceLicenses)
      .values({
        title: title.trim(),
        issuer: issuer.trim(),
        licenseNumber: licenseNumber.trim(),
        jurisdiction: jurisdiction.trim(),
        verificationUrl: safeUrl,
        issuedDate: issuedDate?.trim() || null,
        isActive: true,
        addedByUserId: req.dbUser!.id,
      })
      .returning();

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'REGISTER_COMPLIANCE_LICENSE',
      targetType: 'compliance_license',
      targetId: created.id,
      details: { title: created.title, issuer: created.issuer, licenseNumber: created.licenseNumber },
      ipAddress: req.ip,
    });

    res.status(201).json({ license: created });
  } catch (error) {
    console.error('Admin license registration failed:', error);
    res.status(500).json({ error: 'Failed to register compliance record' });
  }
});

apiRouter.delete('/admin/compliance/:id', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params['id']);
    const [removed] = await db
      .delete(complianceLicenses)
      .where(eq(complianceLicenses.id, id))
      .returning();
    if (!removed) {
      res.status(404).json({ error: 'License entry not found' });
      return;
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'DELETE_COMPLIANCE_LICENSE',
      targetType: 'compliance_license',
      targetId: id,
      details: { title: removed.title, licenseNumber: removed.licenseNumber },
      ipAddress: req.ip,
    });

    res.json({ ok: true });
  } catch (error) {
    console.error('Admin license delete failed:', error);
    res.status(500).json({ error: 'Failed to delete compliance entry' });
  }
});

// Admin KYC Verification Queue
apiRouter.get('/admin/kyc', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    await processDueKycAutoApprovals();
    const rows = await db
      .select({
        submission: kycSubmissions,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(kycSubmissions)
      .innerJoin(users, eq(kycSubmissions.userId, users.id))
      .orderBy(desc(kycSubmissions.createdAt));

    res.json({
      submissions: rows.map((r) => ({
        ...r.submission,
        userTelegramId: r.userTelegramId,
        userUsername: r.userUsername,
        userEmail: r.userEmail,
      })),
    });
  } catch (error) {
    console.error('Admin KYC fetch failed:', error);
    res.status(500).json({ error: 'Failed to load KYC submissions' });
  }
});

apiRouter.post('/admin/kyc/:id/review', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const kycId = Number(req.params['id']);
    const { status, reviewerNotes } = req.body as {
      status?: 'verified' | 'rejected';
      reviewerNotes?: string;
    };

    if (status !== 'verified' && status !== 'rejected') {
      res.status(400).json({ error: 'KYC status must be verified or rejected' });
      return;
    }

    const [updated] = await db
      .update(kycSubmissions)
      .set({
        status,
        reviewerNotes: reviewerNotes?.trim() || null,
        reviewedByUserId: req.dbUser!.id,
        reviewedAt: new Date(),
      })
      .where(eq(kycSubmissions.id, kycId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'KYC submission not found' });
      return;
    }

    await db
      .update(users)
      .set({ kycStatus: status, updatedAt: new Date() })
      .where(eq(users.id, updated.userId));

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: `KYC_${status.toUpperCase()}`,
      targetType: 'kyc_submission',
      targetId: kycId,
      details: { userId: updated.userId, documentType: updated.documentType, reviewerNotes: reviewerNotes ?? null },
      ipAddress: req.ip,
    });

    res.json({ submission: updated });
  } catch (error) {
    console.error('Admin KYC review failed:', error);
    res.status(500).json({ error: 'Failed to review KYC submission' });
  }
});

// Admin Support Desk
apiRouter.get('/admin/support/tickets', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        ticket: supportTickets,
        userTelegramId: users.telegramId,
        userUsername: users.username,
        userEmail: users.email,
      })
      .from(supportTickets)
      .innerJoin(users, eq(supportTickets.userId, users.id))
      .orderBy(desc(supportTickets.updatedAt));

    const enriched = await Promise.all(
      rows.map(async (r) => {
        const msgs = await db
          .select()
          .from(supportMessages)
          .where(eq(supportMessages.ticketId, r.ticket.id));
        return {
          ...r.ticket,
          userTelegramId: r.userTelegramId,
          userUsername: r.userUsername,
          userEmail: r.userEmail,
          messages: msgs,
        };
      }),
    );

    res.json({ tickets: enriched });
  } catch (error) {
    console.error('Admin support tickets fetch failed:', error);
    res.status(500).json({ error: 'Failed to load support tickets' });
  }
});

apiRouter.post('/admin/support/tickets/:id/reply', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const ticketId = Number(req.params['id']);
    const { message, status } = req.body as {
      message?: string;
      status?: 'answered' | 'closed';
    };

    const cleanMsg = (message || '').trim();
    if (cleanMsg.length > 0) {
      await db.insert(supportMessages).values({
        ticketId,
        senderUserId: req.dbUser!.id,
        senderRole: 'admin',
        message: cleanMsg,
      });
    }

    const nextStatus = status === 'closed' ? 'closed' : 'answered';
    const [updated] = await db
      .update(supportTickets)
      .set({ status: nextStatus, updatedAt: new Date() })
      .where(eq(supportTickets.id, ticketId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Support ticket not found' });
      return;
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'SUPPORT_TICKET_REPLY',
      targetType: 'support_ticket',
      targetId: ticketId,
      details: { status: nextStatus },
      ipAddress: req.ip,
    });

    res.json({ ticket: updated });
  } catch (error) {
    console.error('Admin support reply failed:', error);
    res.status(500).json({ error: 'Failed to reply to support ticket' });
  }
});

apiRouter.get('/admin/audit-logs', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const rows = await db
      .select({
        log: auditLogs,
        actorEmail: users.email,
        actorUsername: users.username,
        actorTelegramId: users.telegramId,
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorUserId, users.id))
      .orderBy(desc(auditLogs.createdAt))
      .limit(100);

    res.json({
      logs: rows.map((r) => ({
        ...r.log,
        actorLabel: r.actorEmail || r.actorUsername || r.actorTelegramId || 'System',
      })),
    });
  } catch (error) {
    console.error('Audit logs fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

apiRouter.get('/admin/export/transactions', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const [allDeposits, allWithdrawals] = await Promise.all([
      db.select().from(deposits).orderBy(desc(deposits.createdAt)),
      db.select().from(withdrawals).orderBy(desc(withdrawals.createdAt)),
    ]);

    const lines = [
      ['Type', 'ID', 'UserID', 'Asset', 'Network', 'Amount', 'Fee', 'Status', 'TxHash', 'Timestamp']
        .map(escapeCsvCell)
        .join(','),
    ];

    for (const d of allDeposits) {
      lines.push(
        [
          'DEPOSIT',
          d.id,
          d.userId,
          d.assetSymbol,
          d.network,
          d.verifiedAmount ?? d.submittedAmount,
          '0',
          d.status,
          d.txHash,
          d.createdAt.toISOString(),
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }

    for (const w of allWithdrawals) {
      lines.push(
        [
          'WITHDRAWAL',
          w.id,
          w.userId,
          w.assetSymbol,
          w.network,
          w.amount,
          w.networkFee,
          w.status,
          w.txHash ?? '',
          w.createdAt.toISOString(),
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }

    await recordAuditLog({
      actorUserId: req.dbUser!.id,
      action: 'EXPORT_TRANSACTIONS_CSV',
      targetType: 'report',
      targetId: 'transactions',
      details: { depositsCount: allDeposits.length, withdrawalsCount: allWithdrawals.length },
      ipAddress: req.ip,
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="meridian-transactions-report.csv"');
    res.send(lines.join('\n'));
  } catch (error) {
    console.error('CSV export failed:', error);
    res.status(500).json({ error: 'Failed to export transaction report' });
  }
});

async function maybeCreditReferralForDeposit(userId: number, depositId: number, verifiedAmount: number) {
  if (!Number.isFinite(verifiedAmount) || verifiedAmount <= 0) return;
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow || !userRow.referredByUserId) return;

  const settings = await getPlatformSettingsMap();
  if (settings['referral_enabled'] !== 'true') return;

  const rate = Number(settings['referral_commission_rate'] ?? '0.05');
  if (!Number.isFinite(rate) || rate <= 0) return;

  const rewardAmount = Number((verifiedAmount * rate).toFixed(6));
  if (rewardAmount <= 0) return;

  await db.insert(referralRewards).values({
    referrerUserId: userRow.referredByUserId,
    referredUserId: userId,
    sourceType: 'deposit',
    sourceRecordId: depositId,
    commissionRate: rate.toFixed(4),
    rewardAmount: rewardAmount.toFixed(6),
    status: 'credited',
  });
}
