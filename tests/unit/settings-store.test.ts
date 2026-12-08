import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { initPaths } from '../../src/main/paths'
import { deepMerge, SettingsStore } from '../../src/main/storage/settings'

let dir: string
let previousDataDir: string | undefined

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsd-unit-'))
  previousDataDir = process.env.DSD_DATA_DIR
  process.env.DSD_DATA_DIR = dir
  initPaths(process.cwd())
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  if (previousDataDir === undefined) delete process.env.DSD_DATA_DIR
  else process.env.DSD_DATA_DIR = previousDataDir
})

describe('SettingsStore', () => {
  it('a missing file gives the defaults', async () => {
    const store = new SettingsStore()
    await store.load()
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
  })

  it('update merges deeply, keeps the other values, and writes a file with "version": 1', async () => {
    const store = new SettingsStore()
    await store.load()
    store.update({ agent: { maxSteps: 7 } })
    await store.flush()
    expect(store.get().agent).toEqual({ askBeforeBigTasks: true, reviewPlanFirst: false, maxSteps: 7 })
    const file = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))
    expect(file.version).toBe(1)
    expect(file.agent.maxSteps).toBe(7)
    const again = new SettingsStore()
    await again.load()
    expect(again.get().agent.maxSteps).toBe(7)
  })

  it('settings missing from an older file get their defaults', async () => {
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, theme: 'light' }))
    const store = new SettingsStore()
    await store.load()
    expect(store.get().theme).toBe('light')
    expect(store.get().agent).toEqual(DEFAULT_SETTINGS.agent)
    expect(store.get().web.searchPricePer1k).toBe(0.75)
  })

  it('a file that is not valid JSON falls back to the defaults', async () => {
    writeFileSync(join(dir, 'settings.json'), '{ nope')
    const store = new SettingsStore()
    await store.load()
    expect(store.get()).toEqual(DEFAULT_SETTINGS)
  })

  it('the shared defaults are never changed by an update', async () => {
    const store = new SettingsStore()
    await store.load()
    store.update({ theme: 'light', pricing: { 'deepseek-flash': { peak: { hit: 9 } } } })
    expect(DEFAULT_SETTINGS.theme).toBe('dark')
    expect(DEFAULT_SETTINGS.pricing['deepseek-flash'].peak.hit).toBe(0.006)
    expect(store.get().pricing['deepseek-flash'].peak).toEqual({ hit: 9, miss: 0.3, out: 1.2 })
  })
})

describe('deepMerge', () => {
  it('merges objects, replaces arrays and primitives, and ignores undefined', () => {
    expect(deepMerge({ a: { b: 1, c: 2 }, list: [1, 2] }, { a: { b: 5 }, list: [9], x: undefined })).toEqual({ a: { b: 5, c: 2 }, list: [9] })
    expect(deepMerge({ a: 1 }, undefined)).toEqual({ a: 1 })
  })
})
