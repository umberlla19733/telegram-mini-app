import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  telegramId: text('telegram_id').unique(),
  username: text('username'),
  fullName: text('full_name'),
  email: text('email'),
  role: text('role').notNull().default('user'), // 'user' | 'admin'
  accountStatus: text('account_status').notNull().default('active'), // 'active' | 'restricted'
  kycStatus: text('kyc_status').notNull().default('unverified'), // 'unverified' | 'pending' | 'verified' | 'rejected'
  investmentStatus: text('investment_status').notNull().default('awaiting_deposit'), // 'active' | 'awaiting_deposit' | 'paused'
  language: text('language').notNull().default('en'), // 'en' | 'fa'
  referralCode: text('referral_code').notNull().unique(),
  referredByUserId: integer('referred_by_user_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const supportedAssets = pgTable(
  'supported_assets',
  {
    id: serial('id').primaryKey(),
    symbol: text('symbol').notNull(), // 'USDT' | 'USDC'
    network: text('network').notNull(), // 'TRC20' | 'BEP20' | 'ARBITRUM' | 'BASE'
    networkLabel: text('network_label').notNull(),
    contractAddress: text('contract_address').notNull(),
    tokenDecimals: integer('token_decimals').notNull().default(6),
    depositAddress: text('deposit_address').notNull(),
    minDeposit: numeric('min_deposit', { precision: 18, scale: 6 }).notNull().default('20'),
    withdrawalFee: numeric('withdrawal_fee', { precision: 18, scale: 6 }).notNull().default('1'),
    minWithdrawal: numeric('min_withdrawal', { precision: 18, scale: 6 }).notNull().default('10'),
    requiredConfirmations: integer('required_confirmations').notNull().default(12),
    isActive: boolean('is_active').notNull().default(true),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('supported_assets_symbol_network_idx').on(table.symbol, table.network)],
);

export const deposits = pgTable('deposits', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  assetSymbol: text('asset_symbol').notNull(),
  network: text('network').notNull(),
  txHash: text('tx_hash').notNull().unique(),
  submittedAmount: numeric('submitted_amount', { precision: 18, scale: 6 }).notNull(),
  verifiedAmount: numeric('verified_amount', { precision: 18, scale: 6 }),
  depositAddress: text('deposit_address').notNull(),
  fromAddress: text('from_address'),
  blockNumber: text('block_number'),
  confirmations: integer('confirmations').notNull().default(0),
  status: text('status').notNull().default('pending'), // 'pending' | 'confirmed' | 'rejected'
  verificationSource: text('verification_source').default('awaiting_check'),
  verificationNotes: text('verification_notes'),
  verifiedByUserId: integer('verified_by_user_id'),
  verifiedAt: timestamp('verified_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const withdrawals = pgTable('withdrawals', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  assetSymbol: text('asset_symbol').notNull(),
  network: text('network').notNull(),
  destinationAddress: text('destination_address').notNull(),
  amount: numeric('amount', { precision: 18, scale: 6 }).notNull(),
  networkFee: numeric('network_fee', { precision: 18, scale: 6 }).notNull(),
  netAmount: numeric('net_amount', { precision: 18, scale: 6 }).notNull(),
  txHash: text('tx_hash'),
  status: text('status').notNull().default('pending'), // 'pending' | 'processing' | 'completed' | 'rejected'
  adminNotes: text('admin_notes'),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const exchangeOrders = pgTable('exchange_orders', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  targetCurrency: text('target_currency').notNull().default('IRR'), // 'IRR' | 'AMD'
  fromAsset: text('from_asset').notNull().default('USDT'),
  usdAmount: numeric('usd_amount', { precision: 18, scale: 6 }).notNull(),
  rateIrr: numeric('rate_irr', { precision: 18, scale: 2 }).notNull(),
  feePct: numeric('fee_pct', { precision: 6, scale: 4 }).notNull(),
  netIrrAmount: numeric('net_irr_amount', { precision: 20, scale: 0 }).notNull(),
  destinationSheba: text('destination_sheba').notNull(),
  bankHolderName: text('bank_holder_name').notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'processing' | 'completed' | 'rejected'
  settlementRef: text('settlement_ref'),
  adminNotes: text('admin_notes'),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const complianceLicenses = pgTable('compliance_licenses', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  issuer: text('issuer').notNull(),
  licenseNumber: text('license_number').notNull(),
  jurisdiction: text('jurisdiction').notNull(),
  verificationUrl: text('verification_url'),
  issuedDate: text('issued_date'),
  isActive: boolean('is_active').notNull().default(true),
  addedByUserId: integer('added_by_user_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const kycSubmissions = pgTable('kyc_submissions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  documentType: text('document_type').notNull(), // 'national_id' | 'passport'
  fullLegalName: text('full_legal_name').notNull(),
  documentNumber: text('document_number').notNull(),
  nationality: text('nationality').notNull(),
  dateOfBirth: text('date_of_birth').notNull(),
  frontImageData: text('front_image_data').notNull(),
  selfieImageData: text('selfie_image_data'),
  status: text('status').notNull().default('pending'), // 'pending' | 'verified' | 'rejected'
  autoApproveAt: timestamp('auto_approve_at'),
  reviewerNotes: text('reviewer_notes'),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const profitEntries = pgTable('profit_entries', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  entryDate: text('entry_date').notNull(),
  entryType: text('entry_type').notNull().default('realized'),
  principalBasis: numeric('principal_basis', { precision: 18, scale: 6 }).notNull(),
  profitAmount: numeric('profit_amount', { precision: 18, scale: 6 }).notNull(),
  returnPct: numeric('return_pct', { precision: 10, scale: 4 }).notNull(),
  strategyNote: text('strategy_note'),
  recordedByUserId: integer('recorded_by_user_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const referralRewards = pgTable('referral_rewards', {
  id: serial('id').primaryKey(),
  referrerUserId: integer('referrer_user_id')
    .references(() => users.id)
    .notNull(),
  referredUserId: integer('referred_user_id')
    .references(() => users.id)
    .notNull(),
  sourceType: text('source_type').notNull(),
  sourceRecordId: integer('source_record_id').notNull(),
  commissionRate: numeric('commission_rate', { precision: 6, scale: 4 }).notNull(),
  rewardAmount: numeric('reward_amount', { precision: 18, scale: 6 }).notNull(),
  status: text('status').notNull().default('credited'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const referralClaims = pgTable('referral_claims', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  amount: numeric('amount', { precision: 18, scale: 6 }).notNull(),
  status: text('status').notNull().default('pending'), // 'pending' | 'approved' | 'rejected'
  adminNotes: text('admin_notes'),
  reviewedByUserId: integer('reviewed_by_user_id'),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const welcomeBonuses = pgTable('welcome_bonuses', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull()
    .unique(),
  depositId: integer('deposit_id')
    .references(() => deposits.id)
    .notNull(),
  qualifyingAmount: numeric('qualifying_amount', { precision: 18, scale: 6 }).notNull(),
  bonusAmount: numeric('bonus_amount', { precision: 18, scale: 6 }).notNull(),
  status: text('status').notNull().default('credited'), // 'credited' | 'revoked'
  unlockAt: timestamp('unlock_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id').references(() => users.id),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  details: text('details').notNull(),
  ipAddress: text('ip_address'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const supportTickets = pgTable('support_tickets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id)
    .notNull(),
  subject: text('subject').notNull(),
  category: text('category').notNull().default('general'), // 'deposit' | 'withdrawal' | 'kyc' | 'exchange' | 'general'
  status: text('status').notNull().default('open'), // 'open' | 'answered' | 'closed'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const supportMessages = pgTable('support_messages', {
  id: serial('id').primaryKey(),
  ticketId: integer('ticket_id')
    .references(() => supportTickets.id)
    .notNull(),
  senderUserId: integer('sender_user_id')
    .references(() => users.id)
    .notNull(),
  senderRole: text('sender_role').notNull().default('user'), // 'user' | 'admin'
  message: text('message').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  deposits: many(deposits),
  withdrawals: many(withdrawals),
  exchangeOrders: many(exchangeOrders),
  profitEntries: many(profitEntries),
}));

export const depositsRelations = relations(deposits, ({ one }) => ({
  user: one(users, { fields: [deposits.userId], references: [users.id] }),
}));

export const withdrawalsRelations = relations(withdrawals, ({ one }) => ({
  user: one(users, { fields: [withdrawals.userId], references: [users.id] }),
}));

export const exchangeOrdersRelations = relations(exchangeOrders, ({ one }) => ({
  user: one(users, { fields: [exchangeOrders.userId], references: [users.id] }),
}));

export const profitEntriesRelations = relations(profitEntries, ({ one }) => ({
  user: one(users, { fields: [profitEntries.userId], references: [users.id] }),
}));
