import { db } from './index.ts';
import { platformSettings, supportedAssets } from './schema.ts';

let seededOnce = false;

const DEFAULT_ASSETS = [
  {
    symbol: 'USDT',
    network: 'TRC20',
    networkLabel: 'TRON (TRC20)',
    contractAddress: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    tokenDecimals: 6,
    depositAddress: 'TJprVrzh5ZsXZpyWLG6A8ExEqqN3NYC5ko',
    minDeposit: '25',
    withdrawalFee: '1.5',
    minWithdrawal: '20',
    requiredConfirmations: 19,
    isActive: true,
  },
  {
    symbol: 'USDT',
    network: 'BEP20',
    networkLabel: 'BNB Smart Chain (BEP20)',
    contractAddress: '0x55d398326f99059fF775485246999027B3197955',
    tokenDecimals: 18,
    depositAddress: '0xD44ff8095B12b7cCF54bC167D762b2683D609470',
    minDeposit: '25',
    withdrawalFee: '0.8',
    minWithdrawal: '15',
    requiredConfirmations: 15,
    isActive: true,
  },
  {
    symbol: 'USDC',
    network: 'BASE',
    networkLabel: 'Base Mainnet',
    contractAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    tokenDecimals: 6,
    depositAddress: '0xD44ff8095B12b7cCF54bC167D762b2683D609470',
    minDeposit: '20',
    withdrawalFee: '0.5',
    minWithdrawal: '10',
    requiredConfirmations: 10,
    isActive: true,
  },
];

const DEFAULT_SETTINGS = [
  { key: 'referral_enabled', value: 'true' },
  { key: 'referral_commission_rate', value: '0.05' },
  { key: 'referral_signup_bonus', value: '5' }, // $5 bonus deposited upon friend signup
  { key: 'referral_withdraw_min', value: '100' }, // $100 minimum before admin-approved payout
  { key: 'referral_trigger', value: 'signup_and_verified_deposit' },
  { key: 'irr_exchange_enabled', value: 'true' },
  { key: 'irr_exchange_rate', value: '685000' }, // 1 USDT = 685,000 IRR (68,500 Toman) configurable by admin
  { key: 'irr_exchange_fee_pct', value: '0.01' }, // 1% conversion fee
  { key: 'amd_exchange_enabled', value: 'true' },
  { key: 'amd_exchange_rate', value: '395' }, // 1 USDT = 395 AMD configurable by admin
  { key: 'amd_exchange_fee_pct', value: '0.01' }, // 1% conversion fee
  { key: 'first_deposit_bonus_enabled', value: 'true' },
  { key: 'first_deposit_bonus_min', value: '300' }, // $300 minimum on first confirmed deposit
  { key: 'first_deposit_bonus_amount', value: '200' }, // $200 one-time promotional balance bonus
];

export async function ensureDefaultsSeeded(): Promise<void> {
  if (seededOnce) return;
  try {
    const existingAssets = await db.select({ id: supportedAssets.id }).from(supportedAssets).limit(1);
    if (existingAssets.length === 0) {
      await db.insert(supportedAssets).values(DEFAULT_ASSETS).onConflictDoNothing();
    }
    await db.insert(platformSettings).values(DEFAULT_SETTINGS).onConflictDoNothing();
    seededOnce = true;
  } catch (error) {
    console.error('Lazy default seed failed:', error);
    throw new Error('Failed to initialize platform defaults', { cause: error });
  }
}
