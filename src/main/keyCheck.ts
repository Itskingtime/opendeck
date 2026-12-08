import type { KeyName } from '@shared/types'

export type KeyCheck = { ok: true } | { ok: false; error: string }

const LABEL: Record<KeyName, string> = { openrouter: 'OpenRouter', deepseek: 'DeepSeek' }

/** `fetchImpl` is only for unit tests. The key goes to its own provider and nowhere else. */
export async function checkKey(
  name: KeyName, key: string, cfg: { baseUrl: string; openrouterBaseUrl: string }, fetchImpl: typeof fetch = fetch
): Promise<KeyCheck> {
  const k = key.trim()
  if (!k) return { ok: false, error: `Paste your ${LABEL[name]} key first.` }
  if (!/^\S{20,300}$/.test(k)) return { ok: false, error: "That doesn't look like a key. Copy it again from the provider's site." }
  const target = name === 'openrouter' ? `${cfg.openrouterBaseUrl}/key` : `${cfg.baseUrl}/user/balance`
  let res: Response
  try {
    res = await fetchImpl(target, { headers: { Authorization: `Bearer ${k}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  } catch {
    return { ok: false, error: `Can't reach ${LABEL[name]}. Check your internet connection.` }
  }
  if (res.ok) return { ok: true }
  if (res.status === 401 || res.status === 403) return { ok: false, error: `${LABEL[name]} says this key is not valid.` }
  return { ok: false, error: `${LABEL[name]} answered with error ${res.status}. Try again in a minute.` }
}
