// The OpenRouter models that live and end-to-end tests use (OR §12). Prices are from 2026-12-07 (USD per 1M tokens, input / output).
import type { CatalogModel } from '@shared/types'

export const TEST_MODELS = {
  reasoningTools: { prefer: 'google/gemini-3.5-flash-lite', need: { tools: true, vision: true, mandatory: true } },   // $0.30 / $2.50
  signatures:     { prefer: 'anthropic/claude-haiku-5.5',  need: { tools: true, thinking: true } },                  // $0.10 / $0.50
  noReasoning:    { prefer: 'meta-llama/llama-3.1-8b-instruct', need: { tools: true, thinking: false } },            // $0.05 / $0.08
  noTools:        { prefer: 'google/gemma-3-4b-it', need: { tools: false } }                                          // $0.05 / $0.10
} as const

const ability: Record<string, (m: CatalogModel) => boolean> = {
  tools: (m) => m.tools, vision: (m) => m.vision, mandatory: (m) => m.thinking.mandatory, thinking: (m) => m.thinking.supported
}
const fits = (m: CatalogModel, need: Record<string, boolean>): boolean => Object.entries(need).every(([name, want]) => ability[name]?.(m) === want)

/**
 * The preferred id when the catalog has it with the abilities the test needs, else the model with the lowest output price
 * that has the same abilities (not a free one, one whose price varies, or one that is about to leave OpenRouter).
 * Logs `LIVE: using <id> for <name>` whenever it does not use `prefer`.
 */
export function pick(catalog: CatalogModel[], spec: { prefer: string; need: Record<string, boolean> }, name = spec.prefer): string {
  const usable = catalog.filter((m) => m.provider === 'openrouter')
  const preferred = usable.find((m) => m.id === spec.prefer)
  if (preferred && fits(preferred, spec.need)) return preferred.id
  const cheapest = usable
    .filter((m) => fits(m, spec.need) && !m.id.endsWith(':free') && !m.expires && m.price.out !== null && m.price.out > 0)
    .sort((a, b) => (a.price.out as number) - (b.price.out as number))[0]
  if (!cheapest) throw new Error(`The catalog has no model for "${name}" (${JSON.stringify(spec.need)}), and ${spec.prefer} does not fit.`)
  console.log(`LIVE: using ${cheapest.id} for ${name}`)
  return cheapest.id
}
