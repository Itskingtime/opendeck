import { describe, expect, it } from 'vitest'
import { listShells, resolveShell } from '../../src/main/terminal/shells'

const WSL_BASH = 'C:\\Windows\\System32\\bash.exe'
const env = { SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ComSpec: 'D:\\Win\\cmd.exe' }
const none = () => null

describe('resolveShell: Git Bash', () => {
  it('returns the first existing path of the usual places, and never the WSL bash', () => {
    const present = new Set([WSL_BASH, 'C:\\Program Files (x86)\\Git\\bin\\bash.exe', 'C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'])
    const sh = resolveShell('gitbash', { env, exists: (p) => present.has(p) })
    expect(sh.file).toBe('C:\\Program Files (x86)\\Git\\bin\\bash.exe')
    expect(sh.interactiveArgs).toEqual(['--login', '-i'])
    expect(sh.commandArgs('echo hi')).toEqual(['--login', '-c', 'echo hi'])
  })

  it('checks the Program Files location first and the per-user install last', () => {
    const all = () => true
    expect(resolveShell('gitbash', { env, exists: all }).file).toBe('C:\\Program Files\\Git\\bin\\bash.exe')
    const onlyUser = (p: string) => p.includes('AppData')
    expect(resolveShell('gitbash', { env, exists: onlyUser }).file).toBe('C:\\Users\\me\\AppData\\Local\\Programs\\Git\\bin\\bash.exe')
  })

  it('a path from the settings wins when it exists, but the WSL bash is ignored even there', () => {
    const present = new Set(['E:\\tools\\git\\bash.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'])
    expect(resolveShell('gitbash', { env, gitBashPath: 'E:\\tools\\git\\bash.exe', exists: (p) => present.has(p) }).file).toBe('E:\\tools\\git\\bash.exe')
    expect(resolveShell('gitbash', { env, gitBashPath: 'E:\\missing\\bash.exe', exists: (p) => present.has(p) }).file).toBe('C:\\Program Files\\Git\\bin\\bash.exe')
    expect(resolveShell('gitbash', { env, gitBashPath: WSL_BASH, exists: (p) => present.has(p) || p === WSL_BASH }).file).toBe('C:\\Program Files\\Git\\bin\\bash.exe')
  })

  it('says "Git Bash not found." when only the WSL bash exists', () => {
    expect(() => resolveShell('gitbash', { env, exists: (p) => p === WSL_BASH })).toThrow('Git Bash not found.')
  })
})

describe('resolveShell: cmd and PowerShell', () => {
  it('cmd uses %ComSpec% (else the System32 path) and runs a command as one string', () => {
    const sh = resolveShell('cmd', { env })
    expect(sh.file).toBe('D:\\Win\\cmd.exe')
    expect(sh.interactiveArgs).toEqual([])
    expect(sh.commandArgs('echo "a b"')).toBe('/d /s /c "echo "a b""')
    expect(resolveShell('cmd', { env: {} }).file).toBe('C:\\Windows\\System32\\cmd.exe')
  })

  it('PowerShell falls back to the System32 path when pwsh is missing, and uses pwsh when it is there', () => {
    expect(resolveShell('powershell', { env, findPwsh: none }).file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
    expect(resolveShell('powershell', { env, findPwsh: () => 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }).file).toBe('C:\\Program Files\\PowerShell\\7\\pwsh.exe')
    expect(resolveShell('powershell', { env, findPwsh: none }).interactiveArgs).toEqual(['-NoLogo'])
  })

  it('a PowerShell command is passed encoded (UTF-16, base64) with the progress bar turned off', () => {
    const args = resolveShell('powershell', { env, findPwsh: none }).commandArgs('Write-Output "it\'s ok"') as string[]
    expect(args.slice(0, 6)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'])
    expect(Buffer.from(args[6], 'base64').toString('utf16le')).toBe(`$ProgressPreference='SilentlyContinue'\nWrite-Output "it's ok"`)
  })
})

describe('listShells', () => {
  it('flags the shells that are not installed', () => {
    const list = listShells({ env, exists: () => false, findPwsh: none })
    expect(list).toEqual([
      { kind: 'powershell', label: 'PowerShell', available: true },
      { kind: 'cmd', label: 'Command Prompt', available: true },
      { kind: 'gitbash', label: 'Git Bash', available: false }
    ])
  })
})
