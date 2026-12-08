import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { lastAssistantText, launchApp, sendPrompt, tempDir, waitForRunEnd } from './helpers'

// One app with an mcp.json that has a good server (tests/fixtures/mcp-echo-server.mjs) and a broken one.
test.describe.configure({ mode: 'serial' })
const dataDir = tempDir()
let app: ElectronApplication
let win: Page

const row = (server: string) => win.locator(`[data-testid="mcp-status-row"][data-server="${server}"]`)

test.describe('Stage 8.1: MCP client', () => {
  test.beforeAll(async () => {
    writeFileSync(join(dataDir, 'mcp.json'), JSON.stringify({
      mcpServers: {
        echotest: { command: 'node', args: [join(process.cwd(), 'tests', 'fixtures', 'mcp-echo-server.mjs')] },
        broken: { command: 'does-not-exist-xyz' }
      }
    }))
    ;({ app, win } = await launchApp({ dataDir }))
    await win.selectOption('[data-testid="thinking-picker"]', 'low')
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. the settings list the servers: one connected with its tools, one with an error', async () => {
    await win.click('[data-testid="settings-button"]')
    await win.locator('[data-testid="settings-dialog"]').getByRole('button', { name: 'MCP', exact: true }).click()
    await expect(row('echotest')).toContainText('connected', { timeout: 30_000 })
    await expect(row('echotest')).toContainText('2 tools')
    await expect(row('broken')).toContainText('error', { timeout: 30_000 })
    await win.keyboard.press('Escape')
  })

  test('2. a tool of the server can be run directly', async () => {
    const r = await win.evaluate(() => window.api.debug.runTool('mcp__echotest__echo', { message: 'hi' }))
    expect(r.isError).toBe(false)
    expect(r.content).toBe('echo: hi')
  })

  test('3. the AI uses the tool and tells what it returned', async () => {
    await sendPrompt(win, 'Use the echo tool to echo the word pineapple, then tell me what it returned.')
    await waitForRunEnd(win)
    await expect(win.locator('[data-testid="tool-block"][data-tool="mcp__echotest__echo"][data-state="ok"]').first()).toBeVisible()
    expect((await lastAssistantText(win)).toLowerCase()).toContain('pineapple')
    const recent = await win.evaluate(() => window.api.activity.list(5))
    expect(recent.map((e) => e.tool)).toContain('mcp__echotest__echo')
  })

  test('4. a picture from a tool reaches the AI', async () => {
    await win.keyboard.press('Control+n')
    await sendPrompt(win, 'Call the red_square tool and tell me the color of the image. One word.')
    await waitForRunEnd(win)
    expect((await lastAssistantText(win)).toLowerCase()).toContain('red')
  })

  test('5. Reload connects the servers again', async () => {
    await win.click('[data-testid="settings-button"]')
    await win.locator('[data-testid="settings-dialog"]').getByRole('button', { name: 'MCP', exact: true }).click()
    await win.click('[data-testid="mcp-reload"]')
    await expect(row('echotest')).toContainText('connected', { timeout: 30_000 })
    await expect(row('echotest')).toContainText('2 tools')
  })
})
