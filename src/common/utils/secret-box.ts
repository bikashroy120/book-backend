import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';

/**
 * Small authenticated-encryption helper for secrets stored in the database
 * (courier API keys, cached OAuth tokens).
 *
 * The key is derived from `secret` with SHA-256 and a fixed label, so any
 * sufficiently long secret works. Output format: `v1:<iv>:<tag>:<ciphertext>`
 * (base64url parts).
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (!secret || secret.length < 16) {
      throw new Error('SecretBox needs a secret of at least 16 characters');
    }
    this.key = createHash('sha256')
      .update(`hosonta:secret-box:${secret}`)
      .digest();
  }

  encrypt(plainText: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [VERSION, iv, tag, encrypted]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64url'),
      )
      .join(':');
  }

  decrypt(payload: string): string {
    const [version, iv, tag, encrypted] = payload.split(':');
    if (version !== VERSION || !iv || !tag || encrypted === undefined) {
      throw new Error('Unsupported secret format');
    }
    const decipher = createDecipheriv(
      ALGORITHM,
      this.key,
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encrypted, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  encryptJson(value: unknown): string {
    return this.encrypt(JSON.stringify(value));
  }

  decryptJson<T>(payload: string): T {
    return JSON.parse(this.decrypt(payload)) as T;
  }
}
