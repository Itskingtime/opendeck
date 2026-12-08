import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings'
import { buildSystemPrompt, type PromptOptions } from '../../src/main/agent/prompt'

const NOW = new Date(2026, 11, 7, 14, 35, 12)   // local time; 14:35 must never reach the prompt
const build = (offeredTools: string[], settings: Settings = DEFAULT_SETTINGS, control?: PromptOptions['control']) =>
  buildSystemPrompt({ now: NOW, settings, workingFolder: 'C:\\Work', offeredTools, control })

describe('buildSystemPrompt (PLAN §19)', () => {
  it('names only the date, never the time', () => {
    const p = build([])
    expect(p).toContain('Today is 2026-12-07 (Monday).')
    expect(p).not.toMatch(/14:35|2:35/)
  })

  it('without tools there is no tool paragraph, no working folder and no plan lines', () => {
    const p = build([])
    expect(p).not.toContain('You can act on this PC')
    expect(p).not.toContain('Working folder')
    expect(p).not.toMatch(/ask_user|set_plan|update_tasks|run_shell/)
  })

  it('with the planning tools the question, plan and task lines are there', () => {
    const p = build(['read_file', 'ask_user', 'set_plan', 'update_tasks'])
    expect(p).toContain('Working folder: C:\\Work.')
    expect(p).toContain('first call ask_user with 2 to 4 short multiple-choice questions')
    expect(p).toContain('For any task that needs 3 or more tool steps, call set_plan with 3 to 8 short tasks, then start working right away.')
    expect(p).toContain('Keep the plan current with update_tasks')
    expect(p).toContain('When finished, reply with a short summary')
    expect(p).not.toContain('run_shell')                  // not offered: its line is left out
  })

  it('a line that names a tool leaves out when that tool is not offered', () => {
    const p = build(['read_file', 'set_plan'])
    expect(p).toContain('call set_plan')
    expect(p).not.toContain('update_tasks')
    expect(p).not.toContain('Stop to ask the user mid-task')
  })

  it('with "ask before big tasks" off the AI is told not to ask up front', () => {
    const p = build(['ask_user', 'set_plan'], { ...DEFAULT_SETTINGS, agent: { ...DEFAULT_SETTINGS.agent, askBeforeBigTasks: false } })
    expect(p).toContain('Do not ask clarifying questions up front.')
    expect(p).not.toContain('Asking first:')
  })

  it('Take control adds the control section with the screen, the screenshot size and the way coordinates are counted', () => {
    const control = { displayLabel: 'Display 1 (primary) 1920×1200 @125%', imgW: 1280, imgH: 800, coordMode: 'pixels' as const }
    const p = build(['read_file', 'ask_user', 'computer'], DEFAULT_SETTINGS, control)
    expect(p).toContain('COMPUTER CONTROL MODE is on. You control the mouse and keyboard of Display 1 (primary) 1920×1200 @125% with the computer tool.')
    expect(p).toContain('- Start with action "screenshot".')
    expect(p).toContain('- Coordinates: x and y are pixels in the latest screenshot (1280x800), origin at the top-left corner.')
    expect(p).toContain('call ask_user instead of guessing')
    expect(p.endsWith('When the task is done, stop calling tools and summarize.')).toBe(true)
  })

  it('in 0-1000 mode the coordinates line says so, and without ask_user the password line is left out', () => {
    const p = build(['computer'], DEFAULT_SETTINGS, { displayLabel: 'Display 2', imgW: 1280, imgH: 720, coordMode: 'norm1000' })
    expect(p).toContain("numbers from 0 to 1000 across the screenshot's width and height")
    expect(p).not.toContain('1280x720')
    expect(p).not.toContain('ask_user')
  })

  it('there is no control section without the computer tool, or without control information', () => {
    expect(build(['read_file'], DEFAULT_SETTINGS, { displayLabel: 'X', imgW: 1, imgH: 1, coordMode: 'pixels' })).not.toContain('COMPUTER CONTROL MODE')
    expect(build(['computer'])).not.toContain('COMPUTER CONTROL MODE')
  })

  it('the user instructions are added at the end', () => {
    const p = build([], { ...DEFAULT_SETTINGS, systemPrompt: 'Answer in Dutch.' })
    expect(p.endsWith("User's instructions:\nAnswer in Dutch.")).toBe(true)
  })
})
