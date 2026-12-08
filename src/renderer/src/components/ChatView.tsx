import { useState, type DragEvent } from 'react'
import { useChatStore } from '../store/chatStore'
import { ChatHeader } from './ChatHeader'
import { Composer } from './Composer'
import { ErrorBar } from './ErrorBar'
import { MessageList } from './MessageList'
import { TaskList } from './TaskList'
import { TerminalPanel } from './TerminalPanel'

export function ChatView() {
  const error = useChatStore((s) => s.error)
  const canRetry = useChatStore((s) => !s.runId && !s.sending && !!s.chat?.messages.some((m) => m.role === 'user' && m.meta === 'normal'))
  const regenerate = useChatStore((s) => s.regenerate)
  const addAttachments = useChatStore((s) => s.addAttachments)
  const [dragging, setDragging] = useState(false)

  // Drag and drop works on the whole chat column; the border lights up while a file is over it.
  const hasFiles = (e: DragEvent): boolean => [...e.dataTransfer.types].includes('Files')
  return (
    <main
      className={`relative flex min-w-0 flex-1 flex-col ${dragging ? 'outline-2 -outline-offset-2 outline-dashed outline-accent' : ''}`}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDragging(false)
        void addAttachments([...e.dataTransfer.files])
      }}
    >
      <ChatHeader />
      <MessageList />
      <TaskList />
      {error && <ErrorBar message={error} onRetry={canRetry ? () => void regenerate() : undefined} />}
      <Composer />
      <TerminalPanel />
    </main>
  )
}
