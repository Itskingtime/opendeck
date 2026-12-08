import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import type { ChatIndexEntry, FileRef, Project, ProjectsFile } from '@shared/types'
import { log } from '../log'
import { dataPath } from '../paths'
import { readJson, writeJsonAtomic } from './json'

/** What the project store needs from the chats: to list them and to move one out of a project. */
export interface ProjectChats {
  list(): Promise<ChatIndexEntry[]>
  setOptions(id: string, o: { projectId?: string | null }): Promise<unknown>
}

export interface ProjectPatch { name?: string; instructions?: string; workingFolder?: string | null }

/** Projects (PLAN §13.2) as `data/projects.json`. The objects handed out are the live ones, so a running reply sees edits at once. */
export class ProjectStore {
  private projects: Project[] = []

  constructor(private chats: ProjectChats) {}

  async load(): Promise<void> {
    const file = await readJson<ProjectsFile | null>(dataPath('projects.json'), null)
    this.projects = file && file.version === 1 && Array.isArray(file.projects) ? file.projects : []
  }

  /** Newest first. */
  list(): Project[] {
    return [...this.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  get(id: string): Project | undefined {
    return this.projects.find((p) => p.id === id)
  }

  private must(id: string): Project {
    const p = this.get(id)
    if (!p) throw new Error('That project no longer exists.')
    return p
  }

  private async save(p?: Project): Promise<void> {
    if (p) p.updatedAt = new Date().toISOString()
    await writeJsonAtomic(dataPath('projects.json'), { version: 1, projects: this.projects } satisfies ProjectsFile)
  }

  async create(name: string): Promise<Project> {
    const now = new Date().toISOString()
    const project: Project = { id: randomUUID(), name: name.trim() || 'New project', instructions: '', workingFolder: null, files: [], createdAt: now, updatedAt: now }
    this.projects.push(project)
    await this.save()
    return project
  }

  async update(id: string, patch: ProjectPatch): Promise<Project> {
    const p = this.must(id)
    if (patch.name !== undefined) p.name = patch.name.trim() || p.name
    if (patch.instructions !== undefined) p.instructions = patch.instructions
    if (patch.workingFolder !== undefined) p.workingFolder = patch.workingFolder?.trim() || null
    await this.save(p)
    return p
  }

  /** Deletes the project and its saved copies of files. Its chats stay, without a project. */
  async remove(id: string): Promise<void> {
    this.must(id)
    for (const entry of await this.chats.list()) {
      if (entry.projectId === id) await this.chats.setOptions(entry.id, { projectId: null })
    }
    this.projects = this.projects.filter((p) => p.id !== id)
    await this.save()
    await rm(dataPath('files', id), { recursive: true, force: true }).catch((e: Error) => log.warn('Could not remove the files of a project:', e.message))
  }

  /** A file that was attached to the project (it was saved by `ingestFile`). */
  async addFile(id: string, file: FileRef): Promise<Project> {
    const p = this.must(id)
    p.files = [...p.files.filter((f) => f.id !== file.id), file]
    await this.save(p)
    return p
  }

  async removeFile(id: string, fileId: string): Promise<Project> {
    const p = this.must(id)
    p.files = p.files.filter((f) => f.id !== fileId)
    await this.save(p)
    await rm(dataPath('files', id, fileId), { recursive: true, force: true }).catch((e: Error) => log.warn('Could not remove a project file:', e.message))
    return p
  }
}
