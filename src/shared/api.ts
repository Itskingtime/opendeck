import type {
  ActivityEntry, CatalogResult, Chat, ChatIndexEntry, ControlLogEntry, CreditsInfo, DisplayInfo, EndpointInfo, EnvStatus, FileRef, ImageRef,
  KeyName, KeysStatus, McpServerStatus, ModelInfo, Owner, PlanDecision, Project, QuestionAnswer, Rect, RunMode, SearchHit, ShellKind, StatsResult, TermInfo, ThinkingLevel
} from './types'
import type { ControlStatus, RunEvent } from './events'
import type { Settings } from './settings'

export type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T

export interface Api {
  chats: {
    list(): Promise<ChatIndexEntry[]>; get(chatId: string): Promise<Chat>; create(projectId: string | null): Promise<Chat>
    rename(chatId: string, title: string): Promise<ChatIndexEntry>; remove(chatId: string): Promise<{ ok: true }>
    pin(chatId: string, pinned: boolean): Promise<ChatIndexEntry>
    setOptions(chatId: string, o: { model?: string; thinking?: ThinkingLevel; projectId?: string | null }): Promise<Chat>
    search(query: string): Promise<SearchHit[]>; exportMarkdown(chatId: string, targetFile?: string): Promise<{ file: string } | null>
  }
  run: {
    send(req: { chatId: string; text: string; images: ImageRef[]; files: FileRef[]; mode: RunMode }): Promise<{ runId: string; userMessageId: string }>
    regenerate(chatId: string): Promise<{ runId: string }>
    editResend(req: { chatId: string; userMessageId: string; text: string; images: ImageRef[]; files: FileRef[] }): Promise<{ runId: string; userMessageId: string }>
    stop(runId: string): Promise<{ ok: true }>
    answer(runId: string, toolCallId: string, answers: QuestionAnswer[]): Promise<{ ok: true }>
    reviewPlan(runId: string, toolCallId: string, decision: PlanDecision): Promise<{ ok: true }>
    onEvent(cb: (ev: RunEvent) => void): () => void
  }
  images: { ingest(ownerId: string, name: string, bytes: Uint8Array): Promise<ImageRef>; captureScreen(ownerId: string, displayId: number | null): Promise<ImageRef> }
  files: {
    ingest(owner: Owner, name: string, bytes: Uint8Array): Promise<FileRef>
    addPageImages(owner: Owner, fileId: string, pages: Uint8Array[]): Promise<FileRef>
    getPathForFile(file: File): string
  }
  projects: {
    list(): Promise<Project[]>; create(name: string): Promise<Project>
    update(id: string, patch: { name?: string; instructions?: string; workingFolder?: string | null }): Promise<Project>
    remove(id: string): Promise<{ ok: true }>; removeFile(id: string, fileId: string): Promise<Project>
  }
  settings: { get(): Promise<Settings>; update(patch: DeepPartial<Settings>): Promise<Settings> }
  env: { status(): Promise<EnvStatus>; reload(): Promise<EnvStatus> }
  keys: {
    status(): Promise<KeysStatus>
    set(req: { name: KeyName; key: string }): Promise<{ ok: true; status: KeysStatus } | { ok: false; error: string }>
    remove(name: KeyName): Promise<KeysStatus>
  }
  models: {
    list(): Promise<ModelInfo[]>; catalog(force?: boolean): Promise<CatalogResult>
    endpoints(id: string): Promise<EndpointInfo[]>; ranking(kind: 'speed' | 'delay'): Promise<string[]>; stats(): Promise<StatsResult>
  }
  account: { credits(): Promise<CreditsInfo> }
  term: {
    create(o: { shell?: ShellKind; cwd?: string }): Promise<TermInfo>; input(termId: string, data: string): void
    resize(termId: string, cols: number, rows: number): void; kill(termId: string): Promise<{ ok: true }>
    list(): Promise<TermInfo[]>; snapshot(termId: string): Promise<string>
    shells(): Promise<{ kind: ShellKind; label: string; available: boolean }[]>
    onData(cb: (p: { termId: string; data: string }) => void): () => void
    onExit(cb: (p: { termId: string; exitCode: number | null }) => void): () => void
    onCreated(cb: (info: TermInfo) => void): () => void
  }
  control: { displays(): Promise<DisplayInfo[]>; log(runId: string): Promise<ControlLogEntry[]>; onStatus(cb: (s: ControlStatus) => void): () => void }
  mcp: { status(): Promise<McpServerStatus[]>; reload(): Promise<McpServerStatus[]>; openConfig(): Promise<{ ok: true }> }
  activity: { list(limit: number): Promise<ActivityEntry[]> }
  preview: { put(html: string): Promise<{ url: string }>; save(suggestedName: string, content: string): Promise<{ file: string } | null> }
  app: { pickFolder(): Promise<string | null>; openPath(path: string): Promise<{ ok: true }> }
  debug: {
    runTool(name: string, args: unknown, chatId?: string): Promise<{ content: string; images: ImageRef[]; isError: boolean }>
    openInputTarget(): Promise<{ bounds: Rect }>
    readInputTarget(): Promise<{ value: string; clicks: number; dblclicks: number; rightClicks: number; wheel: number; drag: Rect | null }>
    openPreview(html: string): Promise<{ ok: true }>
    nativeCheck(): Promise<{ pty: string; koffi: string; sharp: string }>
    saveKeysFromEnv(): Promise<{ saved: KeyName[] }>
  }
}
