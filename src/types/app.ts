export type Language = 'en' | 'fa' | 'ar' | 'hi' | 'hy';

export type NavTab = 'home' | 'deposit' | 'performance' | 'withdraw' | 'profile';

export type ChartRange = '7d' | '30d' | '90d' | 'all';

export interface UserProfile {
  id: number;
  uid: string;
  telegramId: string | null;
  username: string | null;
  fullName: string | null;
  email: string | null;
  role: 'user' | 'admin' | string;
  accountStatus: string;
  kycStatus?: string;
  investmentStatus: string;
  language: Language | string;
  referralCode: string;
  referredByUserId: number | null;
  createdAt: string;
}

export interface SupportedAsset {
  id: number;
  symbol: string;
  network: string;
  networkLabel: string;
  contractAddress: string;
  tokenDecimals: number;
  depositAddress: string;
  minDeposit: string;
  withdrawalFee: string;
  minWithdrawal: string;
  requiredConfirmations: number;
  isActive: boolean;
}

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
  approvedReferralCredits?: number;
  pendingReferralClaim?: number;
  referralWithdrawMin?: number;
  welcomeBonusCredits?: number;
  welcomeBonusEnabled?: boolean;
  welcomeBonusMin?: number;
  welcomeBonusAmount?: number;
  availableBalance: number;
  lockedBalance: number;
  nextUnlockAt: string | null;
  investmentStatus: string;
  performanceSeries: Record<ChartRange, PerformancePoint[]>;
}

export interface ExchangeConfig {
  enabled: boolean;
  rateIrr: number;
  feePct: number;
  amdEnabled?: boolean;
  rateAmd?: number;
  amdFeePct?: number;
  firstDepositBonusEnabled?: boolean;
  firstDepositBonusMin?: number;
  firstDepositBonusAmount?: number;
}

export interface ExchangeOrder {
  id: number;
  userId: number;
  targetCurrency?: 'IRR' | 'AMD' | string;
  fromAsset: string;
  usdAmount: string;
  rateIrr: string;
  feePct: string;
  netIrrAmount: string;
  destinationSheba: string;
  bankHolderName: string;
  status: 'pending' | 'processing' | 'completed' | 'rejected' | string;
  settlementRef: string | null;
  adminNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface ComplianceLicense {
  id: number;
  title: string;
  issuer: string;
  licenseNumber: string;
  jurisdiction: string;
  verificationUrl: string | null;
  issuedDate: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface KycSubmission {
  id: number;
  userId: number;
  documentType: 'national_id' | 'passport' | string;
  fullLegalName: string;
  documentNumber: string;
  nationality: string;
  dateOfBirth: string;
  frontImageData: string;
  selfieImageData?: string | null;
  status: 'pending' | 'verified' | 'rejected' | string;
  autoApproveAt?: string | null;
  reviewerNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface PublicActivityItem {
  id: string;
  type: 'deposit' | 'withdrawal';
  memberLabel: string;
  assetSymbol: string;
  network: string;
  amount: number;
  timestamp: string;
}

export interface SupportMessage {
  id: number;
  ticketId: number;
  senderUserId: number;
  senderRole: 'user' | 'admin' | string;
  message: string;
  createdAt: string;
}

export interface SupportTicket {
  id: number;
  userId: number;
  subject: string;
  category: string;
  status: 'open' | 'answered' | 'closed' | string;
  createdAt: string;
  updatedAt: string;
  messages: SupportMessage[];
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface DepositRecord {
  id: number;
  userId: number;
  assetSymbol: string;
  network: string;
  txHash: string;
  submittedAmount: string;
  verifiedAmount: string | null;
  depositAddress: string;
  fromAddress: string | null;
  blockNumber: string | null;
  confirmations: number;
  status: 'pending' | 'confirmed' | 'rejected' | string;
  verificationSource: string | null;
  verificationNotes: string | null;
  createdAt: string;
  verifiedAt: string | null;
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface WithdrawalRecord {
  id: number;
  userId: number;
  assetSymbol: string;
  network: string;
  destinationAddress: string;
  amount: string;
  networkFee: string;
  netAmount: string;
  txHash: string | null;
  status: 'pending' | 'processing' | 'completed' | 'rejected' | string;
  adminNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface ProfitEntry {
  id: number;
  userId: number;
  entryDate: string;
  entryType: 'realized' | 'unrealized' | string;
  principalBasis: string;
  profitAmount: string;
  returnPct: string;
  strategyNote: string | null;
  createdAt: string;
}

export interface ReferralReward {
  id: number;
  referrerUserId: number;
  referredUserId: number;
  sourceType: string;
  sourceRecordId: number;
  commissionRate: string;
  rewardAmount: string;
  status: string;
  createdAt: string;
}

export interface ReferralClaim {
  id: number;
  userId: number;
  amount: string;
  status: 'pending' | 'approved' | 'rejected' | string;
  adminNotes: string | null;
  createdAt: string;
  reviewedAt: string | null;
  userTelegramId?: string | null;
  userUsername?: string | null;
  userEmail?: string | null;
}

export interface ReferralData {
  referralCode: string;
  referralEnabled: boolean;
  commissionRate: number;
  signupBonus?: number;
  withdrawMin?: number;
  invitedCount: number;
  invitedUsers: Array<{
    id: number;
    username: string | null;
    fullName: string | null;
    createdAt: string;
  }>;
  totalEarned: number;
  approvedEarned?: number;
  pendingClaimAmount?: number;
  unclaimedEarned?: number;
  rewards: ReferralReward[];
  claims?: ReferralClaim[];
}

export interface PortfolioPayload {
  user: UserProfile;
  summary: PortfolioSummary;
  deposits: DepositRecord[];
  withdrawals: WithdrawalRecord[];
  exchangeOrders: ExchangeOrder[];
  profitEntries: ProfitEntry[];
  referrals: ReferralReward[];
  referralClaims?: ReferralClaim[];
}

export interface AdminOverview {
  totalUsers: number;
  activeInvestors: number;
  totalVerifiedDeposits: number;
  totalCompletedWithdrawals: number;
  totalRealizedProfit: number;
  pendingDepositsCount: number;
  pendingWithdrawalsCount: number;
  configuredAssetsCount: number;
}

export interface AdminUserRow extends UserProfile {
  portfolio: PortfolioSummary;
}

export interface AuditLogEntry {
  id: number;
  actorUserId: number | null;
  actorLabel: string;
  action: string;
  targetType: string;
  targetId: string | null;
  details: string;
  ipAddress: string | null;
  createdAt: string;
}
