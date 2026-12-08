import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ReplyTiming, Usage } from '@shared/types'
import { allCostsReal, replyLine, usageTip } from '../../src/renderer/src/lib/format'
import { zeroUsage } from '../../src/main/storage/chats'
import { ModelStats } from '../../src/main/storage/modelStats'

const fileIn = (): string => join(mkdtempSync(join(tmpdir(), 'dsd-stats-')), 'model-stats.json')
const usage = (over: Partial<Usage> = {}): Usage => ({ ...zeroUsage(), requests: 1, ...over })
const timing = (ttftMs: number, tokPerSec: number | null): ReplyTiming => ({ ttftMs, totalMs: ttftMs + 1000, tokPerSec })
const M = 'x/model'

describe('ModelStats (OR §7.2)', () => {
  it('keeps only the newest 50 samples out of 60 replies', async () => {
    const file = fileIn()
    const stats = new ModelStats(file)
    for (let i = 1; i <= 60; i++) stats.recordReply(M, { usage: usage({ costUsd: 0.001 }), timing: timing(i, i) })
    await stats.flush()
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.models[M].samples).toHaveLength(50)
    expect(saved.models[M].samples[0].ttftMs).toBe(11)                    // the first ten were dropped, newest last
    expect(saved.models[M].samples[49].ttftMs).toBe(60)
    expect(stats.summary(M)).toMatchObject({ replies: 60, medianTtftMs: 35.5, medianTokPerSec: 35.5 })   // the middle of 11 to 60
    expect(stats.summary(M)?.costUsd).toBeCloseTo(0.06, 9)
  })

  it('takes the middle value for an odd count and the mean of the two middle ones for an even count', () => {
    const stats = new ModelStats(fileIn())
    for (const ttft of [300, 100, 200]) stats.recordReply(M, { usage: usage(), timing: timing(ttft, 10) })
    expect(stats.summary(M)?.medianTtftMs).toBe(200)
    stats.recordReply(M, { usage: usage(), timing: timing(400, 10) })
    expect(stats.summary(M)?.medianTtftMs).toBe(250)
  })

  it('has no median under 3 values, and a speed of null is not a value', () => {
    const stats = new ModelStats(fileIn())
    stats.recordReply(M, { usage: usage(), timing: timing(100, 10) })
    stats.recordReply(M, { usage: usage(), timing: timing(200, 20) })
    expect(stats.summary(M)).toMatchObject({ medianTtftMs: null, medianTokPerSec: null })
    stats.recordReply(M, { usage: usage(), timing: timing(300, null) })      // 3 delays, but only 2 speeds
    expect(stats.summary(M)).toMatchObject({ medianTtftMs: 200, medianTokPerSec: null })
    stats.recordReply(M, { usage: usage(), timing: timing(400, 30) })
    expect(stats.summary(M)).toMatchObject({ medianTtftMs: 250, medianTokPerSec: 20 })
  })

  it('averages the cost per reply and per run; a model without runs has no per-run average', () => {
    const stats = new ModelStats(fileIn())
    stats.recordReply(M, { usage: usage({ costUsd: 0.02 }), timing: timing(1, 1) })
    stats.recordReply(M, { usage: usage({ costUsd: 0.04 }), timing: timing(1, 1) })
    expect(stats.summary(M)).toMatchObject({ replies: 2, runs: 0, avgCostPerRun: null })
    expect(stats.summary(M)?.avgCostPerReply).toBeCloseTo(0.03, 9)
    stats.recordRun(M, 0.1)
    stats.recordRun(M, 0.2)
    expect(stats.summary(M)?.runs).toBe(2)
    expect(stats.summary(M)?.avgCostPerRun).toBeCloseTo(0.15, 9)
  })

  it('counts which provider served the replies and ignores a missing one', () => {
    const stats = new ModelStats(fileIn())
    for (const by of ['DeepInfra', 'DeepInfra', 'Novita', null, undefined]) stats.recordReply(M, { usage: usage(), timing: timing(1, 1), servedBy: by })
    expect(stats.summary(M)?.providers).toEqual({ DeepInfra: 2, Novita: 1 })
    expect(stats.summary(M)?.lastUsed).toMatch(/^\d{4}-\d\d-\d\dT/)
  })

  it('a model nobody used has no summary; a run without replies has no per-reply average', () => {
    const stats = new ModelStats(fileIn())
    expect(stats.summary('nobody/used')).toBeNull()
    stats.recordRun(M, 0.5)
    expect(stats.summary(M)).toMatchObject({ replies: 0, runs: 1, avgCostPerReply: null, lastUsed: null })
  })

  it('overall() is null under 3 replies and the average reply right above', () => {
    const stats = new ModelStats(fileIn())
    stats.recordReply('a/one', { usage: usage({ promptTokens: 1000, completionTokens: 100, cacheHitTokens: 500 }), timing: timing(1, 1) })
    stats.recordReply('b/two', { usage: usage({ promptTokens: 3000, completionTokens: 300, cacheHitTokens: 0 }), timing: timing(1, 1) })
    expect(stats.overall()).toBeNull()
    stats.recordReply('b/two', { usage: usage({ promptTokens: 2000, completionTokens: 200, cacheHitTokens: 1500 }), timing: timing(1, 1) })
    expect(stats.overall()).toEqual({ avgPromptTokens: 2000, avgCompletionTokens: 200, cacheHitShare: 2000 / 6000 })
    expect(Object.keys(stats.result().perModel).sort()).toEqual(['a/one', 'b/two'])
    expect(stats.result().overall).toEqual(stats.overall())
  })

  it('survives a reload, and an unreadable file starts empty', async () => {
    const file = fileIn()
    const first = new ModelStats(file)
    first.recordReply(M, { usage: usage({ costUsd: 0.5, promptTokens: 7 }), timing: timing(120, 80), servedBy: 'DeepInfra' })
    first.recordRun(M, 0.5)
    await first.flush()
    const again = new ModelStats(file)
    await again.load()
    expect(again.result()).toEqual(first.result())
    expect(again.summary(M)).toMatchObject({ replies: 1, runs: 1, costUsd: 0.5, providers: { DeepInfra: 1 } })
    writeFileSync(file, '{ not json')
    const broken = new ModelStats(file)
    await broken.load()
    expect(broken.result()).toEqual({ perModel: {}, overall: null })
  })
})

describe('the hover texts (OR §10.4)', () => {
  const u = usage({ promptTokens: 12_000, completionTokens: 300, cacheHitTokens: 5000, cacheMissTokens: 7000, costUsd: 0.0012 })

  it('a reply shows its size, cost, cache split and the known parts of its speed', () => {
    const tip = usageTip(u, { timing: timing(812, 92.4), servedBy: 'DeepInfra' }).split('\n')
    expect(tip[0]).toBe('12.3K tok · $0.0012')
    expect(tip[1]).toBe('Cache hit 5,000 · miss 7,000 · output 300')
    expect(tip[2]).toBe('Speed 92 tok/s · first word 0.8 s · served by DeepInfra')
  })

  it('leaves out the parts that are unknown, and the whole line when none is known', () => {
    expect(usageTip(u, { timing: timing(1500, null) }).split('\n')[2]).toBe('first word 1.5 s')
    expect(usageTip(u, { servedBy: 'Novita' }).split('\n')[2]).toBe('served by Novita')
    expect(usageTip(u).split('\n')).toHaveLength(2)
    expect(usageTip(u, { timing: undefined, servedBy: null }).split('\n')).toHaveLength(2)
  })

  it('puts (estimate) after a cost the API did not report', () => {
    expect(usageTip({ ...u, estimated: true }).split('\n')[0]).toBe('12.3K tok · $0.0012 (estimate)')
  })

  it('the line under a reply has the known speed parts and the cost', () => {
    expect(replyLine(u, { timing: timing(812, 92.4), servedBy: 'DeepInfra' })).toBe('Speed 92 tok/s · first word 0.8 s · served by DeepInfra · $0.0012')
    expect(replyLine({ ...u, estimated: true })).toBe('$0.0012 (estimate)')
  })

  it('"Cost as charged" needs every reply to have a reported cost', () => {
    const reply = (estimated?: boolean) => ({ role: 'assistant', usage: { ...u, ...(estimated ? { estimated } : {}) } })
    const user = { role: 'user' }
    expect(allCostsReal([user, reply(), user, reply()])).toBe(true)
    expect(allCostsReal([user, reply(), user, reply(true)])).toBe(false)
    expect(allCostsReal([user])).toBe(false)
    expect(allCostsReal(undefined)).toBe(false)
    expect(allCostsReal([{ role: 'assistant', usage: null }, reply()])).toBe(true)     // a reply that never got a usage block is not counted
  })
})
