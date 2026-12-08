import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, setSettings, tempDir, waitForRunEnd } from './helpers'

// One app, one working folder W and one project for the whole file; the cases build on each other as the plan says.
test.describe.configure({ mode: 'serial' })
const W = tempDir('dsd-e2e-work-')
const fixture = (name: string): string => join(process.cwd(), 'tests', 'fixtures', 'generated', name)
/** Windows may show the same folder with its long or its short name; both count. */
const spellings = (p: string): string[] => [...new Set([p, realpathSync.native(p)])]
const mentions = (text: string, p: string): boolean => spellings(p).some((s) => text.toLowerCase().includes(s.toLowerCase()))
let app: ElectronApplication
let win: Page

test.describe('Stage 6.2: projects and chat settings', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp({ dataDir: tempDir() }))
    await setSettings(win, { defaultThinking: 'off', agent: { askBeforeBigTasks: false } })
    await win.selectOption('[data-testid="thinking-picker"]', 'off')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. a project with instructions, a folder and a file; its chat follows the instructions', async () => {
    await win.click('[data-testid="projects-tab"]')
    await win.click('[data-testid="project-new"]')
    await win.fill('[data-testid="project-name"]', 'Test Proj')
    await win.press('[data-testid="project-name"]', 'Enter')
    await win.fill('[data-testid="project-instructions"]', 'Always end every reply with the word ZEBRA.')
    await win.locator('[data-testid="project-name"]').click()                                 // leaving the box saves it
    await expect.poll(async () => (await win.evaluate(() => window.api.projects.list()))[0]?.instructions).toContain('ZEBRA')
    const project = (await win.evaluate(() => window.api.projects.list()))[0]
    expect(project.name).toBe('Test Proj')
    await win.evaluate(([id, folder]) => window.api.projects.update(id, { workingFolder: folder }), [project.id, W] as const)
    await win.setInputFiles('[data-testid="project-add-files"]', [fixture('notes.txt')])
    await expect(win.locator('[data-testid="file-chip"]').first()).toContainText('notes.txt')
    await expect(win.locator('[data-testid="project-folder"]')).toHaveValue(W)                // the page picked up the folder set elsewhere

    await win.click('[data-testid="project-new-chat"]')
    await expect(win.locator('[data-testid="project-chip"]')).toHaveText('Test Proj')
    await sendPrompt(win, 'Say hello.')
    await waitForRunEnd(win)
    expect((await lastAssistantText(win)).replace(/[^\p{L}\p{N}]+$/u, '')).toMatch(/ZEBRA$/)
  })

  test('2. the files of the project are known to the AI', async () => {
    await sendPrompt(win, 'What is the password hint in the project notes? Answer with one word, then ZEBRA.')
    await waitForRunEnd(win)
    expect((await lastAssistantText(win)).toUpperCase()).toContain('OCTOPUS')
  })

  test('3. the AI runs its commands in the working folder of the project', async () => {
    await sendPrompt(win, 'Use run_shell to run (Get-Location).Path and tell me the exact output.')
    await waitForRunEnd(win)
    expect(mentions(await lastAssistantText(win), W)).toBe(true)
  })

  test('4. a new terminal tab starts in the working folder of the project', async () => {
    await win.keyboard.press('Control+Backquote')
    const panel = win.locator('[data-testid="terminal-panel"]')
    if (!(await panel.isVisible())) await win.keyboard.press('Control+Backquote')
    await expect(panel).toBeVisible()
    await win.click('[data-testid="terminal-new"]')
    await win.click('[data-testid="terminal-new-powershell"]')
    await win.locator('[data-testid="terminal-panel"] .xterm-screen:visible').click()
    await win.keyboard.type('(Get-Location).Path')
    await win.keyboard.press('Enter')
    await expect.poll(async () => mentions(await win.locator('[data-testid="terminal-panel"] .xterm-rows:visible').innerText(), W), { timeout: 15_000 }).toBe(true)
    await win.keyboard.press('Control+Backquote')                                            // hide the terminal again
  })

  test('5. a reply that is cut by the length limit says so', async () => {
    await setSettings(win, { maxOutputTokens: 20 })
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Write a 300 word story.')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="notice"]').filter({ hasText: 'max length limit' }).first()).toBeVisible()
  })

  test('6. the general instructions of the settings are followed', async () => {
    await setSettings(win, { maxOutputTokens: 0, systemPrompt: 'Always reply in uppercase letters only.' })
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Say hello in three words.')
    await waitForRunEnd(win)
    const letters = (await lastAssistantText(win)).replace(/[^A-Za-z]/g, '')
    expect(letters.length).toBeGreaterThan(0)
    expect(letters).toBe(letters.toUpperCase())
  })
})
