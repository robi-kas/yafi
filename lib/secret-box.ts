import 'server-only'
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto'

// Encrypts user-supplied secrets (e.g. Groq API keys) at rest with AES-256-GCM.
// The key comes from AI_KEY_ENCRYPTION_SECRET, which lives only in the server
// environment, never in the database. Each ciphertext is bound to its owner via
// associated data, so a value copied onto another user's row won't decrypt.
//
// Changing AI_KEY_ENCRYPTION_SECRET makes existing values unreadable; users then
// simply re-enter their key.

const VERSION = 'v1'

export class SecretBoxError extends Error {}

function key(): Buffer {
  const secret = process.env.AI_KEY_ENCRYPTION_SECRET
  if (!secret || secret.length < 32) {
    throw new SecretBoxError('AI_KEY_ENCRYPTION_SECRET is not set (needs at least 32 characters).')
  }
  return Buffer.from(hkdfSync('sha256', secret, 'yafi-secret-box', 'aes-256-gcm/v1', 32))
}

export function isSecretBoxConfigured(): boolean {
  const s = process.env.AI_KEY_ENCRYPTION_SECRET
  return !!s && s.length >= 32
}

export function encryptSecret(plaintext: string, ownerId: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(Buffer.from(ownerId))
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}

/** Throws SecretBoxError if the value is malformed, tampered with, or encrypted under another secret/owner. */
export function decryptSecret(box: string, ownerId: string): string {
  const [version, iv, tag, ct] = box.split('.')
  if (version !== VERSION || !iv || !tag || !ct) throw new SecretBoxError('Unrecognised encrypted value.')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
    decipher.setAAD(Buffer.from(ownerId))
    decipher.setAuthTag(Buffer.from(tag, 'base64url'))
    return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8')
  } catch (err) {
    if (err instanceof SecretBoxError) throw err
    throw new SecretBoxError('Encrypted value could not be decrypted.')
  }
}
