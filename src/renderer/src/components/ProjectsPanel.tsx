import { useProjectStore } from '../store/projectStore'
import { useUiStore } from '../store/uiStore'

/** The Projects tab of the sidebar: the list and the button for a new one. */
export function ProjectsPanel() {
  const projects = useProjectStore((s) => s.projects)
  const create = useProjectStore((s) => s.create)
  const openId = useUiStore((s) => (s.view === 'project' ? s.openProjectId : null))
  const showProject = useUiStore((s) => s.showProject)

  return (
    <>
      <div className="px-3 pb-2 pt-1">
        <button
          type="button"
          data-testid="project-new"
          onClick={() => void create()}
          className="btn-ghost w-full justify-start"
        >
          + New project
        </button>
      </div>
      <nav aria-label="Projects" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            data-testid="project-item"
            data-project-id={p.id}
            title={p.name}
            onClick={() => showProject(p.id)}
            className={`relative block w-full truncate rounded-sm px-2.5 py-[7px] text-left text-sm ${p.id === openId ? 'bg-surface text-text before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-0.5 before:bg-text' : 'text-muted hover:bg-[#0a0a0a] hover:text-text'}`}
          >
            {p.name}
          </button>
        ))}
        {projects.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted">No projects yet</p>}
      </nav>
    </>
  )
}
