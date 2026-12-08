import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const MAX_PAGES = 20
const LONG_SIDE = 1600

/**
 * Draws the first pages of a PDF as PNG pictures (PLAN §13.1), so that a model that can read images can read a scanned document.
 * The page size is chosen so that the long side is 1600 px. pdf.js is loaded only when it is needed.
 */
export async function renderPdfPages(bytes: Uint8Array): Promise<{ pages: Uint8Array[]; total: number }> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  // The helper files (fonts, color profiles, wasm) come from the app through dsd://pdfjs/. Options this version does not know are ignored.
  const options = {
    data: bytes.slice(), isEvalSupported: false, wasmUrl: 'dsd://pdfjs/wasm/', cMapUrl: 'dsd://pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: 'dsd://pdfjs/standard_fonts/', iccUrl: 'dsd://pdfjs/iccs/'
  }
  const task = pdfjs.getDocument(options)
  const doc = await task.promise
  try {
    const pages: Uint8Array[] = []
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n)
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(natural.width, natural.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw new Error(`Page ${n} could not be drawn.`)
      pages.push(new Uint8Array(await blob.arrayBuffer()))
      page.cleanup()
    }
    return { pages, total: doc.numPages }
  } finally {
    await task.destroy()
  }
}
