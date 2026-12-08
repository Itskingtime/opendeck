import { memo, useState } from 'react'
import type { UserMessage as UserMsg } from '@shared/types'
import { dsdUrl } from '../lib/attachments'
import { copyText } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { useUiStore } from '../store/uiStore'
import { FileChip } from './FileChip'

function Action({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="btn-ghost h-[26px] px-2 text-xs"
    >
      {label}
    </button>
  )
}

/** A right-aligned bubble with Edit and Copy on hover. App-inserted notes (like the step limit) are small and grey. */
export const UserMessage = memo(function UserMessage({ msg }: { msg: UserMsg }) {
  const busy = useChatStore((s) => s.runId !== null || s.sending)
  const editResend = useChatStore((s) => s.editResend)
  const openLightbox = useUiStore((s) => s.openLightbox)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(msg.text)

  if (msg.meta === 'system_note') return <div className="my-3 text-center text-xs text-muted">{msg.text}</div>

  const save = (): void => {
    const text = draft.trim()
    if (!text) return
    setEditing(false)
    void editResend(msg, text)
  }

  if (editing) {
    return (
      <div className="flex justify-end">
        <div className="w-full max-w-[85%] rounded-sm border border-[#5c5c5c] bg-surface p-2">
          <textarea
            autoFocus
            aria-label="Edit message"
            value={draft}
            rows={Math.min(8, draft.split('\n').length + 1)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault()
                save()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                setEditing(false)
              }
            }}
            className="w-full resize-none bg-transparent px-2 py-1 text-[15px] leading-6 text-text outline-none"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setEditing(false)} className="btn">
              Cancel
            </button>
            <button type="button" disabled={!draft.trim()} onClick={save} className="btn-primary">
              Save &amp; send
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="group flex flex-col items-end gap-1">
      <div
        data-testid="message-user"
        data-message-id={msg.id}
        className="ml-auto w-fit max-w-[75%] whitespace-pre-wrap break-words rounded-sm border border-border bg-surface px-3.5 py-2.5 text-sm leading-[22px]"
      >
        {msg.files.length > 0 && (
          <div className={`flex flex-wrap gap-2 ${msg.text || msg.images.length ? 'mb-2' : ''}`}>
            {msg.files.map((f) => <FileChip key={f.id} file={f} />)}
          </div>
        )}
        {msg.images.length > 0 && (
          <div className={`flex flex-wrap gap-2 ${msg.text ? 'mb-2' : ''}`}>
            {msg.images.map((img) => (
              <img
                key={img.id}
                data-testid="image-thumb"
                src={dsdUrl(img.thumbPath)}
                alt={img.origName}
                title={img.origName}
                onClick={() => openLightbox(img)}
                className="max-h-40 max-w-40 cursor-zoom-in rounded-lg object-contain"
              />
            ))}
          </div>
        )}
        {msg.text}
      </div>
      <div className="flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
        <Action
          label="Edit"
          disabled={busy}
          onClick={() => {
            setDraft(msg.text)
            setEditing(true)
          }}
        />
        <Action label="Copy" onClick={() => void copyText(msg.text)} />
      </div>
    </div>
  )
})
