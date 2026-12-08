import type { Settings } from '@shared/settings'
import type { ImageRef, RunMode } from '@shared/types'

// ---- Shared types of the tools (PLAN §11.1) ----

export interface ToolResult {
  content: string
  images: ImageRef[]
  isError: boolean
  costUsd?: number
  webSearches?: number
}

/** What a tool may use while it runs. */
export interface ToolContext {
  chatId: string
  runId: string
  mode: RunMode
  /** Relative paths resolve against this folder: the project's, else the default one, else the home folder. */
  workingFolder: string
  signal: AbortSignal
  settings: Settings
  /** Whether the model can read pictures. */
  vision: boolean
  /** Live output of a running command (run_shell). */
  emitOutput?: (chunk: string) => void
  /** run_shell tells the run which terminal it is waiting for, so Stop can kill it (null when it is done waiting). */
  setForeground?: (termId: string | null) => void
  /** Take control: where the computer tool reports each step (the banner text). Only set in a control run. */
  control?: { reportStep(step: number, text: string): void }
  /** Text of a PDF or Word file (added in Stage 6.1). */
  extractText?: (absPath: string) => Promise<{ text: string; pages: number | null; scanned: boolean }>
}

/** `ERROR: <CODE>: <one-line message>`; errors are returned to the model, never thrown into the loop. */
export function toolErr(code: string, message: string): ToolResult {
  return { content: `ERROR: ${code}: ${message.replace(/\s+/g, ' ').trim()}`, images: [], isError: true }
}

export function toolOk(content: string, images: ImageRef[] = []): ToolResult {
  return { content, images, isError: false }
}

/** Node's file error codes mapped to the tool error codes. */
export function nodeErrorCode(e: unknown): string {
  switch ((e as NodeJS.ErrnoException | null)?.code) {
    case 'ENOENT':
    case 'ENOTDIR': return 'NOT_FOUND'
    case 'EACCES':
    case 'EPERM': return 'ACCESS_DENIED'
    case 'EEXIST': return 'EXISTS'
    default: return 'FAILED'
  }
}

// ---- The schemas (PLAN §11.2; the descriptions are exact) ----

export interface ToolSchema {
  name: string
  description: string
  parameters: object
}

export const TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: 'read_file',
    description: 'Read a file. Text files return numbered lines. Images return the image. PDF and DOCX return extracted text.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path, absolute or relative to the working folder' },
        start_line: { type: 'integer', minimum: 1, description: 'First line to return (text files). Default 1' },
        max_lines: { type: 'integer', minimum: 1, maximum: 2000, description: 'Default 400' }
      },
      required: ['path']
    }
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a text file. Creates missing folders.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        mode: { type: 'string', enum: ['overwrite', 'append'], description: 'Default overwrite' }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'list_folder',
    description: "List a folder's files and subfolders.",
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        recursive: { type: 'boolean', description: 'Default false. Max depth 3; skips node_modules, .git, out, dist' },
        max_entries: { type: 'integer', minimum: 1, maximum: 2000, description: 'Default 300' }
      },
      required: ['path']
    }
  },
  {
    name: 'run_shell',
    description: 'Run a command in a new visible terminal tab. Waits until it finishes or times out. Use background=true for servers and watchers; check them later with shell_output.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string' },
        shell: { type: 'string', enum: ['powershell', 'cmd', 'gitbash'], description: 'Default powershell' },
        cwd: { type: 'string', description: 'Default: the working folder' },
        timeout_seconds: { type: 'integer', minimum: 1, maximum: 3600, description: 'Default 120' },
        background: { type: 'boolean', description: 'Return after 3 seconds and keep it running. Default false' }
      },
      required: ['command']
    }
  },
  {
    name: 'shell_output',
    description: 'Read the current output and status of a command started with run_shell.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' }, last_lines: { type: 'integer', minimum: 1, maximum: 2000, description: 'Default 200' } },
      required: ['id']
    }
  },
  {
    name: 'shell_stop',
    description: 'Stop a command started with run_shell (kills its whole process tree).',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
  },
  {
    name: 'fetch_url',
    description: 'Download a web page and return its main text as Markdown. Images return the image; PDFs return text.',
    parameters: {
      type: 'object',
      properties: { url: { type: 'string' }, max_chars: { type: 'integer', minimum: 500, maximum: 100000, description: 'Default 20000' } },
      required: ['url']
    }
  },
  {
    name: 'web_search',
    description: 'Search the web. Returns titles, URLs and snippets. Use fetch_url to read a result.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string' }, max_results: { type: 'integer', minimum: 1, maximum: 20, description: 'Default 8' } },
      required: ['query']
    }
  },
  {
    name: 'ask_user',
    description: "Ask the user 1 to 4 short multiple-choice questions and wait for the answers. Use before big or ambiguous tasks, or when blocked by a choice only the user can make. Put the recommended option first and end its label with ' (Recommended)'. The user can always type their own answer.",
    parameters: {
      type: 'object',
      properties: {
        questions: {
          type: 'array', minItems: 1, maxItems: 4,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              question: { type: 'string' },
              options: {
                type: 'array', minItems: 2, maxItems: 4,
                items: { type: 'object', properties: { label: { type: 'string' }, description: { type: 'string' } }, required: ['label'] }
              },
              multi_select: { type: 'boolean' }
            },
            required: ['id', 'question', 'options']
          }
        }
      },
      required: ['questions']
    }
  },
  {
    name: 'set_plan',
    description: 'Show the user a short numbered plan (3 to 8 tasks) for a multi-step task. Then start working.',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array', minItems: 1, maxItems: 12,
          items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } }, required: ['id', 'title'] }
        }
      },
      required: ['tasks']
    }
  },
  {
    name: 'update_tasks',
    description: 'Update task statuses in the plan. Mark a task running when you start it and done when it is finished.',
    parameters: {
      type: 'object',
      properties: {
        updates: {
          type: 'array', minItems: 1,
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, status: { type: 'string', enum: ['pending', 'running', 'done'] } },
            required: ['id', 'status']
          }
        }
      },
      required: ['updates']
    }
  },
  {
    name: 'take_screenshot',
    description: 'Take a screenshot of a display. The app window is hidden during the capture.',
    parameters: {
      type: 'object',
      properties: { display_id: { type: 'integer', description: 'Default: the display chosen in settings' } }
    }
  },
  {
    name: 'computer',
    description: 'Control the mouse and keyboard on the selected display. Every action returns a new screenshot so you can check the result.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['screenshot', 'move', 'click', 'double_click', 'right_click', 'middle_click', 'drag', 'type', 'key', 'scroll', 'open_app', 'wait'] },
        x: { type: 'number' },
        y: { type: 'number' },
        to_x: { type: 'number', description: 'drag end' },
        to_y: { type: 'number', description: 'drag end' },
        text: { type: 'string', description: 'type: text to type. key: one combo like ctrl+s, alt+tab, enter, win+r. open_app: app name, full path or URI' },
        direction: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
        amount: { type: 'integer', minimum: 1, maximum: 20, description: 'scroll clicks, default 3' },
        seconds: { type: 'number', minimum: 0.1, maximum: 10, description: 'wait time' }
      },
      required: ['action']
    }
  }
]
