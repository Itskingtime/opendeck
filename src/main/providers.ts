import type { ProviderId } from '@shared/types'
import { getDeepSeekKey, getEnvConfig, getOpenRouterKey } from './env'

/** A model id with a "/" goes to OpenRouter, one without goes to DeepSeek's own API (OR §4.1). */
export function providerOf(model: string): ProviderId { return model.includes('/') ? 'openrouter' : 'deepseek' }

export interface Connection { provider: ProviderId; label: 'DeepSeek' | 'OpenRouter'; keyName: string; baseUrl: string; key: string | null }
export function connectionFor(model: string): Connection {
  const cfg = getEnvConfig()
  return providerOf(model) === 'openrouter'
    ? { provider: 'openrouter', label: 'OpenRouter', keyName: 'OPENROUTER_API_KEY', baseUrl: cfg.openrouterBaseUrl, key: getOpenRouterKey() }
    : { provider: 'deepseek', label: 'DeepSeek', keyName: 'DEEPSEEK_API_KEY', baseUrl: cfg.baseUrl, key: getDeepSeekKey() }
}
export function hasKeyFor(model: string): boolean { return !!connectionFor(model).key }
