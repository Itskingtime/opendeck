import { addUsage, usageFromApi } from '@shared/pricing'
import type { Chat } from '@shared/types'
import { completeChat } from '../deepseek/client'
import { toOneLine } from '../deepseek/errors'
import { getModelCaps } from '../deepseek/models'
import { buildChatRequest } from '../deepseek/request'
import { getEnvConfig } from '../env'
import { log } from '../log'
import { hasKeyFor } from '../providers'
import type { ChatStore } from '../storage/chats'
import type { SettingsStore } from '../storage/settings'

const SYSTEM = 'Write a 3 to 6 word title for this conversation. Reply with the title only. No quotes, no ending period.'

/** First line, without quotes or a closing period, at most 60 characters. */
export function cleanTitle(raw: string): string {
  const line = raw.split(/\r?\n/).find((l) => l.trim()) ?? ''
  return line.trim().replace(/^["'“”‘’`\s]+/, '').replace(/["'“”‘’`.\s]+$/, '').slice(0, 60)
}

/**
 * Names a chat after its first message (PLAN §10.4). If the title call fails, the first 40 characters of that message are used.
 * Does nothing unless the title is still the placeholder, and never overwrites a title the user typed in the meantime.
 */
export async function autoTitle(deps: { chats: ChatStore; settings: SettingsStore }, chat: Chat): Promise<void> {
  if (chat.titleSource !== 'pending') return
  const first = chat.messages.find((m) => m.role === 'user' && m.meta === 'normal')
  if (!first || first.role !== 'user') return
  const { defaultModel } = getEnvConfig()
  const model = hasKeyFor(defaultModel) ? defaultModel : chat.model    // OR §4.2: the default model names chats, the chat's own model when the default has no key
  let title = ''
  try {
    const body = buildChatRequest({
      model, thinking: 'off', temperature: 0.3, maxOutputTokens: 30, tools: [], caps: getModelCaps(model),
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: first.text.slice(0, 2000) }]
    })
    const reply = await completeChat(body, new AbortController().signal)
    title = cleanTitle(reply.text)
    if (reply.usage) addUsage(chat.usage, usageFromApi(reply.usage, model, new Date(), deps.settings.get().pricing))
  } catch (e) {
    log.warn('Could not make a chat title:', toOneLine(e))
  }
  if (!title) title = first.text.trim().replace(/\s+/g, ' ').slice(0, 40)
  if (chat.titleSource !== 'pending') return
  if (title) chat.title = title
  chat.titleSource = 'auto'
  await deps.chats.save(chat)
}
