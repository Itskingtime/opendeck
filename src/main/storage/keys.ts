import { existsSync, readFileSync } from 'node:fs'
import type { KeyName } from '@shared/types'
import { writeJsonAtomic } from './json'

// No electron import: the encryption (safeStorage) is passed in.
export interface Cipher {
  available(): boolean
  encrypt(plain: string): string            // returns base64
  decrypt(sealed: string): string           // takes base64; throws when it cannot
}
interface KeysFile { version: 1; openrouter?: string; deepseek?: string }   // base64 of encrypted bytes, never plain text
export interface LoadedKeys { openrouter: string | null; deepseek: string | null; unreadable: KeyName[] }

export class KeyStore {
  private data: KeysFile = { version: 1 }
  constructor(private readonly file: string, private readonly cipher: Cipher) {}

  canSave(): boolean { return this.cipher.available() }

  /** Reads the file and decrypts what it can. A key that no longer decrypts (copied from another PC or user) is listed in `unreadable`. */
  load(): LoadedKeys {
    this.data = { version: 1 }
    if (existsSync(this.file)) {
      try {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<KeysFile>
        if (typeof raw.openrouter === 'string') this.data.openrouter = raw.openrouter
        if (typeof raw.deepseek === 'string') this.data.deepseek = raw.deepseek
      } catch {
        // a damaged file counts as empty; the setup screen asks again
      }
    }
    const out: LoadedKeys = { openrouter: null, deepseek: null, unreadable: [] }
    for (const name of ['openrouter', 'deepseek'] as const) {
      const sealed = this.data[name]
      if (!sealed) continue
      try {
        out[name] = this.cipher.decrypt(sealed) || null
      } catch {
        out.unreadable.push(name)
      }
    }
    return out
  }

  async set(name: KeyName, key: string): Promise<void> {
    if (!this.cipher.available()) throw new Error("This PC can't encrypt the key, so it was not saved.")
    this.data = { ...this.data, [name]: this.cipher.encrypt(key) }
    await writeJsonAtomic(this.file, this.data)
  }

  async remove(name: KeyName): Promise<void> {
    const next: KeysFile = { ...this.data }
    delete next[name]
    this.data = next
    await writeJsonAtomic(this.file, this.data)
  }
}
