import type { ModelCaps, ReasoningDetail, ThinkingLevel } from '@shared/types'
import { reasoningParam } from '../openrouter/reasoning'

export type ApiContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
export type ApiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ApiMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ApiContentPart[] }
  | { role: 'assistant'; content: string | null; reasoning_content?: string; reasoning_details?: ReasoningDetail[]; tool_calls?: ApiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string | ApiContentPart[] }
export type ApiTool = { type: 'function'; function: { name: string; description: string; parameters: object } }

export interface ChatRequest {
  model: string; messages: ApiMessage[]
  thinking?: { type: 'enabled' | 'disabled' }                              // DeepSeek API
  reasoning_effort?: 'low' | 'high' | 'max'                                // DeepSeek API
  reasoning?: { enabled: boolean } | { effort: string }                    // OpenRouter
  temperature?: number; max_tokens?: number
  tools?: ApiTool[]; tool_choice?: 'none' | 'auto'
}

/**
 * The request body for one model (OR §5.3). `caps` says which provider it is and what the model supports: OpenRouter takes
 * one `reasoning` object (DeepSeek's `thinking` and `reasoning_effort` are ignored there), and fields a model does not
 * support (tools, tool_choice, temperature, reasoning) are left out.
 */
export function buildChatRequest(p: {
  model: string; thinking: ThinkingLevel; temperature: number; maxOutputTokens: number
  messages: ApiMessage[]; tools: ApiTool[]; toolChoice?: 'none'; caps: ModelCaps
}): ChatRequest {
  const { caps } = p
  const body: ChatRequest = { model: p.model, messages: p.messages }
  if (caps.provider === 'openrouter') {
    const reasoning = reasoningParam(p.thinking, caps.thinking)
    if (reasoning) body.reasoning = reasoning
  } else {
    body.thinking = { type: p.thinking === 'off' ? 'disabled' : 'enabled' }
    if (p.thinking !== 'off') body.reasoning_effort = p.thinking
  }
  const thinksNow = caps.thinking.supported && (p.thinking !== 'off' || caps.thinking.mandatory)
  if (!thinksNow && caps.temperature) body.temperature = p.temperature     // only when thinking is really off
  if (p.maxOutputTokens > 0) body.max_tokens = p.maxOutputTokens
  if (caps.tools && p.tools.length) {
    body.tools = p.tools
    if (p.toolChoice && caps.toolChoice) body.tool_choice = p.toolChoice
  }
  return body
}
