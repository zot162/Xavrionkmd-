import crypto from 'node:crypto';

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

export function assertProductionSecrets(): void {
  if (process.env.NODE_ENV !== 'production') return;

  const jwtSecret = process.env.JWT_SECRET?.trim() || '';
  const encKey = process.env.BROKER_ENCRYPTION_KEY?.trim() || '';
  const errors: string[] = [];

  if (jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be set to a permanent secret of at least 32 characters in production.');
  }
  if (encKey.length < 32) {
    errors.push('BROKER_ENCRYPTION_KEY must be set to a permanent secret of at least 32 characters in production.');
  }
  if (errors.length > 0) {
    throw new Error(`[FATAL SECURITY STARTUP] ${errors.join(' ')}`);
  }
}

export function getKeyManagementMode(): 'PRODUCTION_ENV' | 'DEV_EPHEMERAL' {
  const hasJwt = (process.env.JWT_SECRET?.trim().length ?? 0) >= 32;
  const hasEnc = (process.env.BROKER_ENCRYPTION_KEY?.trim().length ?? 0) >= 32;
  return hasJwt && hasEnc ? 'PRODUCTION_ENV' : 'DEV_EPHEMERAL';
}

function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET missing or too short (< 32 chars) in production.');
  }
  return configured || EPHEMERAL_JWT_SECRET;
}

function getEncryptionKey(): Buffer {
  const raw = process.env.BROKER_ENCRYPTION_KEY?.trim();
  if (raw && raw.length >= 32) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('BROKER_ENCRYPTION_KEY missing or too short (< 32 chars) in production.');
  }
  if (raw) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return EPHEMERAL_ENC_KEY;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  const [ivHex, tagHex, dataHex] = parts.length === 4 && parts[0] === 'v1' ? parts.slice(1) : parts;
  if (!ivHex || !tagHex || !dataHex) throw new Error('Invalid encrypted secret format');
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export interface JwtPayload {
  sub: string;
  email: string;
  role: 'USER' | 'ADMIN' | 'SUPER_ADMIN';
  jti: string;
  exp: number;
  purpose?: 'ACCESS' | 'MFA_CHALLENGE';
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

export function signJwt(
  payload: Omit<JwtPayload, 'exp' | 'jti'>,
  ttlSeconds = 3600 * 12
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const fullPayload: JwtPayload = {
    ...payload,
    purpose: payload.purpose || 'ACCESS',
    jti: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string, expectedPurpose: 'ACCESS' | 'MFA_CHALLENGE' = 'ACCESS'): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(`${header}.${body}`)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtPayload;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    if ((parsed.purpose || 'ACCESS') !== expectedPurpose) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
