import crypto from 'node:crypto';

const EPHEMERAL_SESSION_KEY = crypto.randomBytes(32);

function getSessionSecret(): Buffer {
  const configured = process.env['SESSION_SECRET'];
  if (configured && configured.trim().length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return EPHEMERAL_SESSION_KEY;
}

export interface TelegramVerifiedUser {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  languageCode: string | null;
  startParam: string | null;
  authDate: number;
}

export function verifyTelegramInitData(initData: string): TelegramVerifiedUser {
  const botToken = process.env['TELEGRAM_BOT_TOKEN']?.trim();
  if (!botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN_NOT_CONFIGURED');
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) {
    throw new Error('INVALID_TELEGRAM_INIT_DATA');
  }

  const entries: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      entries.push(`${key}=${value}`);
    }
  });
  entries.sort();
  const dataCheckString = entries.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (hashBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(hashBuf, expectedBuf)) {
    throw new Error('INVALID_TELEGRAM_SIGNATURE');
  }

  const authDate = Number(params.get('auth_date') ?? '0');
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0 || nowSeconds - authDate > 86400) {
    throw new Error('EXPIRED_TELEGRAM_INIT_DATA');
  }

  const rawUser = params.get('user');
  if (!rawUser) {
    throw new Error('MISSING_TELEGRAM_USER');
  }

  const parsed = JSON.parse(rawUser) as {
    id?: number | string;
    username?: string;
    first_name?: string;
    last_name?: string;
    language_code?: string;
  };

  if (!parsed.id) {
    throw new Error('MISSING_TELEGRAM_USER_ID');
  }

  return {
    id: String(parsed.id),
    username: parsed.username ?? null,
    firstName: parsed.first_name ?? null,
    lastName: parsed.last_name ?? null,
    languageCode: parsed.language_code ?? null,
    startParam: params.get('start_param') ?? null,
    authDate,
  };
}

export interface SignedTelegramSessionPayload {
  uid: string;
  telegramId: string;
  exp: number;
}

export function signTelegramSessionToken(uid: string, telegramId: string): string {
  const payload: SignedTelegramSessionPayload = {
    uid,
    telegramId,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `tg.${encoded}.${sig}`;
}

export function verifyTelegramSessionToken(token: string): SignedTelegramSessionPayload | null {
  if (!token.startsWith('tg.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [, encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SignedTelegramSessionPayload;
    if (!payload.uid || !payload.telegramId || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
