import type { Settings } from '@shared/settings'
import type { ImageRef } from '@shared/types'
import { oneLineError } from './format'

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** `dsd://data/<relative path>` for a file the main process saved (served by the dsd:// protocol). */
export function dsdUrl(relativePath: string): string {
  return 'dsd://data/' + relativePath.split('/').map(encodeURIComponent).join('/')
}

export interface AddResult {
  added: ImageRef[]
  problems: string[]
}

/**
 * Checks the count and the size of each picture first, then saves it through the main process (PLAN §12.3).
 * Returns the new pictures and one line for each problem (shown as a toast).
 */
export async function addImageFiles(files: File[], ownerId: string, alreadyThere: number, limits: Settings['images']): Promise<AddResult> {
  const added: ImageRef[] = []
  const problems: string[] = []
  for (const file of files) {
    if (!IMAGE_TYPES.includes(file.type)) {
      problems.push(`${file.name || 'That file'} is not an image (PNG, JPG, WEBP, GIF).`)
      continue
    }
    if (alreadyThere + added.length >= limits.maxPerMessage) {
      problems.push(`You can attach at most ${limits.maxPerMessage} images per message.`)
      break
    }
    if (file.size > limits.maxFileMB * 1024 * 1024) {
      problems.push(`${file.name} is larger than ${limits.maxFileMB} MB.`)
      continue
    }
    try {
      added.push(await window.api.images.ingest(ownerId, file.name || 'image', new Uint8Array(await file.arrayBuffer())))
    } catch (e) {
      problems.push(oneLineError(e))
    }
  }
  return { added, problems: [...new Set(problems)] }
}
