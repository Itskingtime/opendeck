import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp, sendPrompt, waitForRunEnd } from './helpers'

// The five cases continue in one window of one data folder.
test.describe.configure({ mode: 'serial' })
let app: ElectronApplication
let win: Page
const id = (testId: string) => win.locator(`[data-testid="${testId}"]`)

test.describe('Stage 10.2: the top bar and the chat screens', () => {
  test.beforeAll(async () => {
    ;({ app, win } = await launchApp())
  })
  test.afterAll(async () => {
    await app?.close().catch(() => {})
  })

  test('1. the top bar holds the menu and the two buttons and names the window', async () => {
    const bar = id('top-bar')
    await expect(bar).toBeVisible()
    for (const item of ['chats-tab', 'open-models', 'projects-tab', 'settings-button', 'topbar-new-chat']) {
      await expect(bar.locator(`[data-testid="${item}"]`)).toBeVisible()
    }
    expect((await bar.boundingBox())?.height).toBe(48)
    expect(await win.title()).toBe('OpenDeck')
  })

  test('2. a new chat shows the start screen; Browse models opens the Models page and Chat comes back', async () => {
    await expect(id('start-screen')).toBeVisible()
    await expect(id('dot-wave')).toHaveCount(1)
    expect((await id('dot-wave').boundingBox())?.width).toBeGreaterThan(300)
    await id('start-browse-models').click()
    await expect(id('models-page')).toBeVisible()
    await expect(id('sidebar-search')).toHaveCount(0)                       // no chat list on the Models page
    await id('chats-tab').click()
    await expect(id('composer-input')).toBeVisible()
  })

  test('3. Projects shows the projects in the left column; Chat shows the chats again', async () => {
    await id('projects-tab').click()
    await expect(id('project-new')).toBeVisible()
    await expect(id('sidebar-search')).toHaveCount(0)
    await id('chats-tab').click()
    await expect(id('sidebar-search')).toBeVisible()
    await expect(id('project-new')).toHaveCount(0)
  })

  test('4. a message and its answer take the place of the start screen', async () => {
    await sendPrompt(win, 'Say hi in two words.')
    await waitForRunEnd(win)
    await expect(id('message-user')).toHaveCount(1)
    await expect(id('message-assistant')).toHaveCount(1)
    await expect(id('start-screen')).toHaveCount(0)
  })

  test('5. New chat in the top bar gives an empty chat with the start screen', async () => {
    await id('topbar-new-chat').click()
    await expect(id('start-screen')).toBeVisible()
    await expect(id('message-user')).toHaveCount(0)
  })
})
