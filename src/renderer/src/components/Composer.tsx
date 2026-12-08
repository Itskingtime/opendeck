import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { useChatStore } from '../store/chatStore'
import { useSettingsStore } from '../store/settingsStore'
import { useUiStore } from '../store/uiStore'
import { AttachmentTray } from './AttachmentTray'
import { MonitorPicker } from './MonitorPicker'

const MAX_HEIGHT = 8 * 24 + 16   // eight lines of 24 px, plus padding
// Pictures, PDF and Word files, and the text and code files the app reads (PLAN §13.1); other files are checked when they arrive.
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.txt,.md,.csv,.json,.jsonl,.xml,.yaml,.yml,.toml,.ini,.log,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.c,.h,.cpp,.hpp,.cs,.go,.rs,.rb,.php,.swift,.kt,.sql,.sh,.ps1,.bat,.cmd,.html,.css,.scss,.vue,.svelte'
const iconButton = 'icon-btn shrink-0'

/**
 * The message box. Enter sends, Shift+Enter adds a line; while a reply runs the button becomes Stop.
 * Pictures come from the clip button, drag and drop (see ChatView), pasting, or the camera button.
 */
export function Composer() {
  const ready = useChatStore((s) => s.chat !== null)
  const model = useChatStore((s) => s.chat?.model)
  const busy = useChatStore((s) => s.runId !== null || s.sending)
  const waitingForAnswer = useChatStore((s) => Object.values(s.pendingQuestions).some((p) => p.chatId === s.chat?.id))
  const draftImages = useChatStore((s) => s.draftImages)
  const draftFiles = useChatStore((s) => s.draftFiles)
  const processingFiles = useChatStore((s) => s.processingFiles)
  const send = useChatStore((s) => s.send)
  const stop = useChatStore((s) => s.stop)
  const addAttachments = useChatStore((s) => s.addAttachments)
  const removeDraftImage = useChatStore((s) => s.removeDraftImage)
  const removeDraftFile = useChatStore((s) => s.removeDraftFile)
  const captureScreen = useChatStore((s) => s.captureScreen)
  const canSeeImages = useSettingsStore((s) => s.models.find((m) => m.id === model)?.vision ?? true)
  const canUseTools = useSettingsStore((s) => s.models.find((m) => m.id === model)?.tools ?? true)
  const takeControl = useUiStore((s) => s.takeControl)
  const setTakeControl = useUiStore((s) => s.setTakeControl)
  useEffect(() => {
    if (takeControl && (!canSeeImages || !canUseTools)) setTakeControl(false)   // the model was changed to one that cannot see the screen or use tools
  }, [takeControl, canSeeImages, canUseTools, setTakeControl])
  const focusTick = useUiStore((s) => s.focusTick)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
    el.style.overflowY = el.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }, [text])

  useEffect(() => {
    if (ready) input.current?.focus()
  }, [ready, focusTick])

  const canSend = (text.trim() !== '' || draftImages.length > 0 || draftFiles.length > 0) && ready && processingFiles === 0

  const submit = async (): Promise<void> => {
    const message = text.trim()
    if (!canSend || busy) return
    setText('')
    const sent = await send(message)
    if (!sent) setText((current) => current || message)   // keep the text if it was not sent
    input.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    if (e.clipboardData.files.length > 0) {                 // a pasted screenshot or file
      e.preventDefault()
      void addAttachments([...e.clipboardData.files])
    }
  }

  return (
    <div className="mx-auto w-full max-w-[780px] shrink-0 px-4 pb-4">
      <div className={`rounded-sm border bg-surface ${takeControl ? 'border-danger focus-within:border-danger' : 'border-border focus-within:border-[#5c5c5c]'}`}>
        <AttachmentTray images={draftImages} files={draftFiles} onRemove={removeDraftImage} onRemoveFile={removeDraftFile} />
        <textarea
          ref={input}
          data-testid="composer-input"
          rows={1}
          value={text}
          disabled={!ready || waitingForAnswer}
          placeholder={waitingForAnswer ? 'Answer the questions above, or press Stop.' : takeControl ? 'Tell the AI what to do on your screen…' : 'Message OpenDeck'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          className="block max-h-[208px] min-h-6 w-full resize-none bg-transparent px-4 py-3 text-[15px] leading-6 text-text outline-none placeholder:text-muted"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          <input
            ref={filePicker}
            type="file"
            multiple
            hidden
            data-testid="attach-input"
            accept={ACCEPT}
            onChange={(e) => {
              void addAttachments([...(e.target.files ?? [])])
              e.target.value = ''                           // so the same file can be picked again
            }}
          />
          <button type="button" data-testid="attach-button" aria-label="Attach files or images" title="Attach files or images" disabled={!ready} onClick={() => filePicker.current?.click()} className={iconButton}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
            </svg>
          </button>
          <button type="button" data-testid="screenshot-button" aria-label="Attach a screenshot" title="Attach a screenshot of your screen" disabled={!ready} onClick={() => void captureScreen()} className={iconButton}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
          </button>
          <button
            type="button"
            data-testid="take-control-toggle"
            aria-pressed={takeControl}
            aria-label="Take control"
            title={
              !canSeeImages ? `Needs a model that can read images (${model ?? 'the default model'}).`
                : !canUseTools ? `Needs a model that can use tools (${model ?? 'the default model'}).`
                  : 'Take control: the AI looks at your screen and uses the mouse and keyboard'
            }
            disabled={!ready || !canSeeImages || !canUseTools}
            onClick={() => setTakeControl(!takeControl)}
            className={`btn-ghost h-7 shrink-0 ${takeControl ? 'border-danger bg-danger text-white' : ''}`}
          >
            Take control
          </button>
          {takeControl && <MonitorPicker className="max-w-52 truncate" />}
          <span className="flex-1" />
          {busy ? (
            <button type="button" data-testid="stop-button" aria-label="Stop" title="Stop (Esc)" onClick={() => void stop()} className="btn size-8 shrink-0 px-0">
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <rect width="12" height="12" rx="2" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button
              type="button"
              data-testid="send-button"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!canSend}
              onClick={() => void submit()}
              className="btn-primary size-8 shrink-0 px-0"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          )}
        </div>
      </div>
      {draftImages.length > 0 && !canSeeImages && (
        <p className="px-1 pt-1.5 text-xs text-warn">{model} can&apos;t read images. Images will be saved but not sent.</p>
      )}
    </div>
  )
}
