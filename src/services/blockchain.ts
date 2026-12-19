import {
  createPublicClient,
  decodeEventLog,
  erc20Abi,
  formatUnits,
  http,
  isAddress,
  type Chain,
} from 'viem';
import { arbitrum, base, bsc } from 'viem/chains';

export interface OnChainVerificationResult {
  checked: boolean;
  found: boolean;
  verified: boolean;
  amount: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  blockNumber: string | null;
  confirmations: number;
  source: 'onchain_rpc' | 'trongrid' | 'unavailable';
  reason: string;
}

const EVM_CHAINS: Record<string, { chain: Chain; envVar: string; defaultRpc: string }> = {
  BEP20: {
    chain: bsc,
    envVar: 'BSC_RPC_URL',
    defaultRpc: 'https://bsc-dataseed.binance.org',
  },
  ARBITRUM: {
    chain: arbitrum,
    envVar: 'ARBITRUM_RPC_URL',
    defaultRpc: 'https://arb1.arbitrum.io/rpc',
  },
  BASE: {
    chain: base,
    envVar: 'BASE_RPC_URL',
    defaultRpc: 'https://mainnet.base.org',
  },
};

export function validateWalletAddress(network: string, address: string): boolean {
  const trimmed = address.trim();
  if (network === 'TRC20') {
    return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed);
  }
  return isAddress(trimmed);
}

export function extractTxHash(network: string, rawInput: string): string {
  const trimmed = rawInput.trim();
  if (network === 'TRC20') {
    const match = trimmed.match(/([0-9a-fA-F]{64})/);
    return match ? match[1] : trimmed;
  }
  const evmMatch = trimmed.match(/(0x[0-9a-fA-F]{64})/);
  if (evmMatch) return evmMatch[1];
  const bareHex = trimmed.match(/^([0-9a-fA-F]{64})$/);
  return bareHex ? `0x${bareHex[1]}` : trimmed;
}

export function validateTxHash(network: string, txHash: string): boolean {
  const trimmed = txHash.trim();
  if (network === 'TRC20') {
    return /^[0-9a-fA-F]{64}$/.test(trimmed);
  }
  return /^0x[0-9a-fA-F]{64}$/.test(trimmed);
}

async function verifyEvmTokenDeposit(params: {
  network: string;
  txHash: string;
  contractAddress: string;
  depositAddress: string;
  tokenDecimals: number;
  requiredConfirmations: number;
}): Promise<OnChainVerificationResult> {
  const chainEntry = EVM_CHAINS[params.network];
  if (!chainEntry) {
    return {
      checked: false,
      found: false,
      verified: false,
      amount: null,
      fromAddress: null,
      toAddress: null,
      blockNumber: null,
      confirmations: 0,
      source: 'unavailable',
      reason: `Unsupported EVM network: ${params.network}`,
    };
  }

  const rpcUrl = process.env[chainEntry.envVar]?.trim() || chainEntry.defaultRpc;
  const client = createPublicClient({
    chain: chainEntry.chain,
    transport: http(rpcUrl, { timeout: 10000 }),
  });

  try {
    const hash = params.txHash.trim() as `0x${string}`;
    const [receipt, latestBlock] = await Promise.all([
      client.getTransactionReceipt({ hash }),
      client.getBlockNumber(),
    ]);

    if (receipt.status !== 'success') {
      return {
        checked: true,
        found: true,
        verified: false,
        amount: null,
        fromAddress: receipt.from,
        toAddress: receipt.to,
        blockNumber: receipt.blockNumber.toString(),
        confirmations: Number(latestBlock - receipt.blockNumber + 1n),
        source: 'onchain_rpc',
        reason: 'Transaction reverted on-chain',
      };
    }

    const confirmations = Math.max(0, Number(latestBlock - receipt.blockNumber + 1n));
    const expectedContract = params.contractAddress.toLowerCase();
    const expectedDeposit = params.depositAddress.toLowerCase();

    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== expectedContract) continue;
      try {
        const decoded = decodeEventLog({
          abi: erc20Abi,
          data: log.data,
          topics: log.topics,
        });
        if (decoded.eventName === 'Transfer') {
          const to = String(decoded.args.to).toLowerCase();
          if (to === expectedDeposit) {
            const amount = formatUnits(decoded.args.value, params.tokenDecimals);
            const verified = confirmations >= params.requiredConfirmations;
            return {
              checked: true,
              found: true,
              verified,
              amount,
              fromAddress: String(decoded.args.from),
              toAddress: String(decoded.args.to),
              blockNumber: receipt.blockNumber.toString(),
              confirmations,
              source: 'onchain_rpc',
              reason: verified
                ? 'Verified via EVM RPC transfer event log'
                : `Awaiting block confirmations (${confirmations}/${params.requiredConfirmations})`,
            };
          }
        }
      } catch {
        // Non-Transfer event log on contract; continue scanning
      }
    }

    return {
      checked: true,
      found: true,
      verified: false,
      amount: null,
      fromAddress: receipt.from,
      toAddress: receipt.to,
      blockNumber: receipt.blockNumber.toString(),
      confirmations,
      source: 'onchain_rpc',
      reason: 'No matching token transfer to the configured platform deposit address found in receipt',
    };
  } catch (error) {
    return {
      checked: false,
      found: false,
      verified: false,
      amount: null,
      fromAddress: null,
      toAddress: null,
      blockNumber: null,
      confirmations: 0,
      source: 'unavailable',
      reason:
        error instanceof Error
          ? `RPC lookup pending or unavailable: ${error.message.slice(0, 120)}`
          : 'RPC lookup pending or unavailable',
    };
  }
}

async function verifyTrc20Deposit(params: {
  txHash: string;
  contractAddress: string;
  depositAddress: string;
  tokenDecimals: number;
  requiredConfirmations: number;
}): Promise<OnChainVerificationResult> {
  const baseUrl = (process.env['TRONGRID_API_URL']?.trim() || 'https://api.trongrid.io').replace(
    /\/$/,
    '',
  );
  const apiKey = process.env['TRONGRID_API_KEY']?.trim();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey) {
    headers['TRON-PRO-API-KEY'] = apiKey;
  }

  try {
    const [eventsRes, infoRes, nowBlockRes] = await Promise.all([
      fetch(`${baseUrl}/v1/transactions/${params.txHash.trim()}/events`, {
        headers,
        signal: AbortSignal.timeout(10000),
      }),
      fetch(`${baseUrl}/wallet/gettransactioninfobyid`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: params.txHash.trim() }),
        signal: AbortSignal.timeout(10000),
      }),
      fetch(`${baseUrl}/wallet/getnowblock`, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(10000),
      }),
    ]);

    if (!eventsRes.ok || !infoRes.ok) {
      return {
        checked: false,
        found: false,
        verified: false,
        amount: null,
        fromAddress: null,
        toAddress: null,
        blockNumber: null,
        confirmations: 0,
        source: 'unavailable',
        reason: `TronGrid responded with HTTP ${eventsRes.status}/${infoRes.status}`,
      };
    }

    const eventsJson = (await eventsRes.json()) as {
      data?: Array<{
        event_name?: string;
        contract_address?: string;
        result?: { from?: string; to?: string; value?: string };
      }>;
    };
    const infoJson = (await infoRes.json()) as {
      blockNumber?: number;
      receipt?: { result?: string };
    };
    const nowBlockJson = nowBlockRes.ok
      ? ((await nowBlockRes.json()) as { block_header?: { raw_data?: { number?: number } } })
      : {};

    if (!infoJson.blockNumber) {
      return {
        checked: true,
        found: false,
        verified: false,
        amount: null,
        fromAddress: null,
        toAddress: null,
        blockNumber: null,
        confirmations: 0,
        source: 'trongrid',
        reason: 'Transaction not yet confirmed or not found on TRON',
      };
    }

    const latestBlock = nowBlockJson.block_header?.raw_data?.number ?? infoJson.blockNumber;
    const confirmations = Math.max(1, latestBlock - infoJson.blockNumber + 1);

    if (infoJson.receipt?.result && infoJson.receipt.result !== 'SUCCESS') {
      return {
        checked: true,
        found: true,
        verified: false,
        amount: null,
        fromAddress: null,
        toAddress: null,
        blockNumber: String(infoJson.blockNumber),
        confirmations,
        source: 'trongrid',
        reason: `TRON transaction failed: ${infoJson.receipt.result}`,
      };
    }

    const transferEvent = (eventsJson.data ?? []).find(
      (evt) =>
        evt.event_name === 'Transfer' &&
        evt.contract_address === params.contractAddress &&
        evt.result?.to === params.depositAddress,
    );

    if (!transferEvent || !transferEvent.result?.value) {
      return {
        checked: true,
        found: true,
        verified: false,
        amount: null,
        fromAddress: null,
        toAddress: null,
        blockNumber: String(infoJson.blockNumber),
        confirmations,
        source: 'trongrid',
        reason: 'No matching TRC20 transfer to the configured platform deposit address found',
      };
    }

    const rawVal = BigInt(transferEvent.result.value);
    const amount = formatUnits(rawVal, params.tokenDecimals);
    const verified = confirmations >= params.requiredConfirmations;

    return {
      checked: true,
      found: true,
      verified,
      amount,
      fromAddress: transferEvent.result.from ?? null,
      toAddress: transferEvent.result.to ?? null,
      blockNumber: String(infoJson.blockNumber),
      confirmations,
      source: 'trongrid',
      reason: verified
        ? 'Verified via TronGrid TRC20 transfer event'
        : `Awaiting TRON confirmations (${confirmations}/${params.requiredConfirmations})`,
    };
  } catch (error) {
    return {
      checked: false,
      found: false,
      verified: false,
      amount: null,
      fromAddress: null,
      toAddress: null,
      blockNumber: null,
      confirmations: 0,
      source: 'unavailable',
      reason:
        error instanceof Error
          ? `TronGrid verification pending: ${error.message.slice(0, 120)}`
          : 'TronGrid verification pending',
    };
  }
}

export async function verifyDepositOnChain(params: {
  network: string;
  txHash: string;
  contractAddress: string;
  depositAddress: string;
  tokenDecimals: number;
  requiredConfirmations: number;
}): Promise<OnChainVerificationResult> {
  if (params.depositAddress.includes('CONFIGURE_')) {
    return {
      checked: false,
      found: false,
      verified: false,
      amount: null,
      fromAddress: null,
      toAddress: null,
      blockNumber: null,
      confirmations: 0,
      source: 'unavailable',
      reason: 'Platform deposit address must be configured by admin before automated verification',
    };
  }

  if (params.network === 'TRC20') {
    return verifyTrc20Deposit(params);
  }
  return verifyEvmTokenDeposit(params);
}
