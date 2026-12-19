import { describe, it, expect, beforeEach, vi } from 'vitest'
import { encryptSecret, decryptSecret, isSecretBoxConfigured, SecretBoxError } from '../lib/secret-box'

import { encryptSecret, decryptSecret, isSecretBoxConfigured, SecretBoxError } from '../lib/secret-box'

// Hoisted above the import by vitest.
vi.mock('server-only', () => ({}))

const SECRET = 'test-secret-that-is-at-least-32-characters-long'

describe('secret box (AES-256-GCM for user API keys)', () => {
  beforeEach(() => { process.env.AI_KEY_ENCRYPTION_SECRET = SECRET })

  it('round-trips and never stores the plaintext', () => {
    const box = encryptSecret('gsk_abc123SECRET', 'user-1')
    expect(box).not.toContain('gsk_abc123SECRET')
    expect(box.startsWith('v1.')).toBe(true)
    expect(decryptSecret(box, 'user-1')).toBe('gsk_abc123SECRET')
  })

  it('uses a fresh IV each time', () => {
    expect(encryptSecret('same', 'u')).not.toBe(encryptSecret('same', 'u'))
  })

  it('refuses a value copied to another user', () => {
    const box = encryptSecret('gsk_key', 'user-1')
    expect(() => decryptSecret(box, 'user-2')).toThrow(SecretBoxError)
  })

  it('detects tampering', () => {
    const [v, iv, tag, ct] = encryptSecret('gsk_key', 'u').split('.')
    // Flip the first char: it always carries 6 real bits (the last one may be padding).
    const flipped = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1)
    expect(() => decryptSecret([v, iv, tag, flipped].join('.'), 'u')).toThrow(SecretBoxError)
    expect(() => decryptSecret('garbage', 'u')).toThrow(SecretBoxError)
  })

  it('cannot decrypt after the server secret changes', () => {
    const box = encryptSecret('gsk_key', 'u')
    process.env.AI_KEY_ENCRYPTION_SECRET = 'a-completely-different-secret-of-32+-chars'
    expect(() => decryptSecret(box, 'u')).toThrow(SecretBoxError)
  })

  it('requires a 32+ character secret', () => {
    process.env.AI_KEY_ENCRYPTION_SECRET = 'short'
    expect(isSecretBoxConfigured()).toBe(false)
    expect(() => encryptSecret('x', 'u')).toThrow(SecretBoxError)
    delete process.env.AI_KEY_ENCRYPTION_SECRET
    expect(isSecretBoxConfigured()).toBe(false)
  })
})
