import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'

describe('DEFAULT_SETTINGS (PLAN §6)', () => {
  it('theme is dark', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('dark')
  })
  it('agent defaults', () => {
    expect(DEFAULT_SETTINGS.agent.maxSteps).toBe(50)
    expect(DEFAULT_SETTINGS.agent.askBeforeBigTasks).toBe(true)
    expect(DEFAULT_SETTINGS.agent.reviewPlanFirst).toBe(false)
  })
  it('image defaults', () => {
    expect(DEFAULT_SETTINGS.images.maxLongSide).toBe(1280)
  })
  it('web search defaults', () => {
    expect(DEFAULT_SETTINGS.web.searchProvider).toBe('openrouter')            // OD §6.1
    expect(DEFAULT_SETTINGS.web.openrouterSearchModel).toBe('deepseek/deepseek-v4.1-flash')
    expect(DEFAULT_SETTINGS.web.searchPricePer1k).toBe(0.75)
  })
})
