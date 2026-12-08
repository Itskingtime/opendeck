import { useEffect, useRef, useState } from 'react'
import { oneLineError } from '../lib/format'
import { useChatStore } from '../store/chatStore'
import { useProjectStore } from '../store/projectStore'
import { useUiStore } from '../store/uiStore'
import { FileChip } from './FileChip'
import { PageHead } from './ui'

const label = 'mb-1 block text-xs font-medium text-muted'
const field = 'input h-auto w-full py-1.5 text-sm'

/** A line of text that is saved when you leave the box or press Enter. */
function SavedInput({ testId, value, onSave, ...rest }: { testId: string; value: string; onSave: (v: string) => void; placeholder?: string; 'aria-label': string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = (): void => {
    if (draft !== value) onSave(draft)
  }
  return (
    <input
      data-testid={testId}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      className={field}
      {...rest}
    />
  )
}

/** One project (PLAN §13.2): name, instructions, working folder, files, its chats and a button for a new chat in it. */
export function ProjectPage() {
  const id = useUiStore((s) => s.openProjectId)
  const showChat = useUiStore((s) => s.showChat)
  const showToast = useUiStore((s) => s.showToast)
  const askConfirm = useUiStore((s) => s.askConfirm)
  const project = useProjectStore((s) => s.projects.find((p) => p.id === id))
  const { load, update, remove, addFiles, removeFile } = useProjectStore.getState()
  const entries = useChatStore((s) => s.entries)
  const openById = useChatStore((s) => s.openById)
  const newChatInProject = useChatStore((s) => s.newChatInProject)
  const [instructions, setInstructions] = useState(project?.instructions ?? '')
  const filePicker = useRef<HTMLInputElement>(null)

  useEffect(() => void load(), [id, load])                                        // the main process may have changed it
  useEffect(() => setInstructions(project?.instructions ?? ''), [project?.id, project?.instructions])

  if (!project) {
    return (
      <main className="flex min-w-0 flex-1 flex-col items-center justify-center text-sm text-muted">
        <p>This project is gone.</p>
        <button type="button" onClick={showChat} className="mt-2 text-link hover:underline">Back to the chat</button>
      </main>
    )
  }
  const chats = entries.filter((e) => e.projectId === project.id && e.messageCount > 0)

  const choose = async (): Promise<void> => {
    try {
      const folder = await window.api.app.pickFolder()
      if (folder) await update(project.id, { workingFolder: folder })
    } catch (e) {
      showToast(oneLineError(e))
    }
  }

  return (
    <main className="min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[780px] px-8 py-7">
        <div className="mb-4 flex items-center gap-3">
          <button type="button" onClick={showChat} className="btn-ghost h-[26px] px-2 text-xs">← Chat</button>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => askConfirm({ message: `Delete the project "${project.name}"? Its chats stay, without a project.`, confirmLabel: 'Delete', onConfirm: () => void remove(project.id) })}
            className="btn-ghost text-danger"
          >
            Delete project
          </button>
        </div>

        <PageHead eyebrow="Project" title={project.name} />

        <label className={label} htmlFor="project-name">Name</label>
        <SavedInput testId="project-name" aria-label="Project name" value={project.name} onSave={(name) => void update(project.id, { name })} />

        <label className={`${label} mt-5`} htmlFor="project-instructions">Instructions (added to every chat of this project)</label>
        <textarea
          id="project-instructions"
          data-testid="project-instructions"
          rows={5}
          value={instructions}
          placeholder="For example: Answer briefly. The code is in TypeScript."
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={() => { if (instructions !== project.instructions) void update(project.id, { instructions }) }}
          className={`${field} resize-y`}
        />

        <label className={`${label} mt-5`}>Working folder (where the AI's files and commands start)</label>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <SavedInput testId="project-folder" aria-label="Working folder" placeholder="Not set: the default working folder is used" value={project.workingFolder ?? ''} onSave={(workingFolder) => void update(project.id, { workingFolder: workingFolder.trim() || null })} />
          </div>
          <button type="button" onClick={() => void choose()} className="btn h-auto">Choose…</button>
        </div>

        <div className="mb-1 mt-5 flex items-center">
          <span className="flex-1 text-xs font-medium text-muted">Files (the AI gets their text with every message)</span>
          <button type="button" onClick={() => filePicker.current?.click()} className="btn">Add files</button>
          <input
            ref={filePicker}
            type="file"
            multiple
            hidden
            data-testid="project-add-files"
            onChange={(e) => {
              void addFiles(project.id, [...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
        </div>
        {project.files.length === 0 ? (
          <p className="text-sm text-muted">No files yet.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {project.files.map((f) => <FileChip key={f.id} file={f} onRemove={(fileId) => void removeFile(project.id, fileId)} />)}
          </div>
        )}

        <div className="mb-2 mt-8 flex items-center">
          <span className="flex-1 text-xs font-medium text-muted">Chats in this project</span>
          <button type="button" data-testid="project-new-chat" onClick={() => void newChatInProject(project.id)} className="btn-primary">
            New chat in project
          </button>
        </div>
        {chats.length === 0 ? (
          <p className="text-sm text-muted">No chats yet.</p>
        ) : (
          <ul>
            {chats.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => void openById(c.id)} className="block w-full truncate rounded-sm px-2.5 py-[7px] text-left text-sm text-muted hover:bg-[#0a0a0a] hover:text-text">{c.title}</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  )
}
