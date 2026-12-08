import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ShellKind } from '@shared/types'

export interface ShellSpec {
  kind: ShellKind
  label: string
  file: string
  /** Arguments of an interactive shell (a terminal tab the user types in). */
  interactiveArgs: string[]
  /** Arguments that run one command and exit. For cmd this is one string, which node-pty hands over unchanged on Windows. */
  commandArgs(command: string): string[] | string
}

export interface ShellOptions {
  /** `settings.terminal.gitBashPath`; empty = look in the usual places. */
  gitBashPath?: string
  env?: NodeJS.ProcessEnv
  /** Tests inject these; the real ones look at the disk and ask `where.exe`. */
  exists?: (path: string) => boolean
  findPwsh?: () => string | null
}

export const SHELL_KINDS: ShellKind[] = ['powershell', 'cmd', 'gitbash']
export const SHELL_LABELS: Record<ShellKind, string> = { powershell: 'PowerShell', cmd: 'Command Prompt', gitbash: 'Git Bash' }

let pwshCache: string | null | undefined
/** PowerShell 7 (`pwsh.exe`) if `where.exe` knows it. The answer is remembered for the life of the app. */
function findPwshOnPath(): string | null {
  if (pwshCache !== undefined) return pwshCache
  try {
    const out = execFileSync('where.exe', ['pwsh'], { encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    pwshCache = out.split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? null
  } catch {
    pwshCache = null
  }
  return pwshCache
}

/** The places Git Bash is installed by default (PLAN §14.2). `C:\Windows\System32\bash.exe` is WSL and is never used. */
export function gitBashCandidates(env: NodeJS.ProcessEnv = process.env): string[] {
  return [
    'C:\\Program Files\\Git\\bin\\bash.exe',
    'C:\\Program Files (x86)\\Git\\bin\\bash.exe',
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe')] : [])
  ]
}
const isWslBash = (p: string): boolean => /[\\/]system32[\\/]bash\.exe$/i.test(p)

/** Where to find the shell and how to start it. Throws "Git Bash not found." when it is not installed. */
export function resolveShell(kind: ShellKind, o: ShellOptions = {}): ShellSpec {
  const env = o.env ?? process.env
  const exists = o.exists ?? existsSync
  if (kind === 'powershell') {
    const pwsh = (o.findPwsh ?? findPwshOnPath)()
    const file = pwsh ?? join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    return {
      kind, label: SHELL_LABELS[kind], file, interactiveArgs: ['-NoLogo'],
      commandArgs: (command) => {
        // Encoded, so no quote of the command can break; no progress bars in the output.
        const b64 = Buffer.from(`$ProgressPreference='SilentlyContinue'\n${command}`, 'utf16le').toString('base64')
        return ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64]
      }
    }
  }
  if (kind === 'cmd') {
    return {
      kind, label: SHELL_LABELS[kind], file: env.ComSpec || 'C:\\Windows\\System32\\cmd.exe', interactiveArgs: [],
      commandArgs: (command) => `/d /s /c "${command}"`        // /s removes only the outer quotes, so quotes inside survive
    }
  }
  const found = [o.gitBashPath ?? '', ...gitBashCandidates(env)].filter((p) => p.trim() !== '' && !isWslBash(p)).find((p) => exists(p))
  if (!found) throw new Error('Git Bash not found.')
  return {
    kind, label: SHELL_LABELS[kind], file: found, interactiveArgs: ['--login', '-i'],
    commandArgs: (command) => ['--login', '-c', command]
  }
}

/** For the "+" menu: every shell with a flag for whether it is installed. */
export function listShells(o: ShellOptions = {}): { kind: ShellKind; label: string; available: boolean }[] {
  return SHELL_KINDS.map((kind) => {
    try {
      resolveShell(kind, o)
      return { kind, label: SHELL_LABELS[kind], available: true }
    } catch {
      return { kind, label: SHELL_LABELS[kind], available: false }
    }
  })
}
