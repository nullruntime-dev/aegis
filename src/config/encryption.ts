import { createCipheriv, createDecipheriv, randomBytes, scryptSync, createHash } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const IV_LENGTH = 16;
const SALT_LENGTH = 32;
const TAG_LENGTH = 16;

let masterKey: Buffer | null = null;

export function setMasterPassword(password: string, salt?: Buffer): Buffer {
  const useSalt = salt || randomBytes(SALT_LENGTH);
  masterKey = scryptSync(password, useSalt, KEY_LENGTH);
  return useSalt;
}

export function clearMasterKey(): void {
  masterKey = null;
}

export function isMasterKeySet(): boolean {
  return masterKey !== null;
}

export function hashPassword(password: string): string {
  return createHash('sha256').update(password).digest('hex');
}

export function encrypt(plaintext: string): string {
  if (!masterKey) {
    throw new Error('Master key not set');
  }

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, masterKey, iv);

  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const tag = cipher.getAuthTag();

  // Format: iv:tag:encrypted
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
}

export function decrypt(ciphertext: string): string {
  if (!masterKey) {
    throw new Error('Master key not set');
  }

  const parts = ciphertext.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid ciphertext format');
  }

  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const encrypted = parts[2];

  const decipher = createDecipheriv(ALGORITHM, masterKey, iv);
  decipher.setAuthTag(tag);

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}
