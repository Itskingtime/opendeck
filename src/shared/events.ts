import type {
  AssistantMessage, ChatIndexEntry, Message, Question, RunRecord, SummaryRecord, TaskItem, ToolMessage, Usage
} from './types'

// Channel `run:event`, payload `RunEvent`. Every event has `chatId`. Order is preserved.
export type RunEvent =
  | { type: 'run_started'; runId: string; chatId: string; run: RunRecord }
  | { type: 'message_created'; runId: string; chatId: string; message: Message }      // user, assistant placeholder (status 'streaming'), system_note
  | { type: 'reasoning_delta'; runId: string; chatId: string; messageId: string; delta: string }
  | { type: 'text_delta'; runId: string; chatId: string; messageId: string; delta: string }
  | { type: 'tool_call_started'; runId: string; chatId: string; messageId: string; index: number; toolCallId: string; name: string }
  | { type: 'assistant_done'; runId: string; chatId: string; message: AssistantMessage }
  | { type: 'tool_running'; runId: string; chatId: string; toolCallId: string; name: string; args: unknown }
  | { type: 'tool_output'; runId: string; chatId: string; toolCallId: string; chunk: string }   // live shell output (plain text)
  | { type: 'tool_result'; runId: string; chatId: string; message: ToolMessage }
  | { type: 'question'; runId: string; chatId: string; toolCallId: string; questions: Question[] }
  | { type: 'plan_review'; runId: string; chatId: string; toolCallId: string; tasks: TaskItem[] }
  | { type: 'tasks'; runId: string; chatId: string; tasks: TaskItem[] }
  | { type: 'usage'; runId: string; chatId: string; run: Usage; chat: Usage }
  | { type: 'notice'; runId: string | null; chatId: string; level: 'info' | 'warn' | 'error'; text: string }
  | { type: 'retrying'; runId: string; chatId: string; attempt: number; delayMs: number; reason: string }
  | { type: 'summarized'; runId: string; chatId: string; summary: SummaryRecord }
  | { type: 'messages_truncated'; chatId: string; keepThroughIndex: number }          // regenerate / edit
  | { type: 'chat_updated'; chatId: string; entry: ChatIndexEntry }                    // sidebar refresh
  | { type: 'run_finished'; runId: string; chatId: string; run: RunRecord }
export interface ControlStatus { runId: string; step: number; text: string; hotkey: string; active: boolean }
