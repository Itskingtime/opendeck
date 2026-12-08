import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { PDFDocument } from 'pdf-lib'
import JSZip from 'jszip'

const SCANNED_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="240"><rect width="100%" height="100%" fill="white"/>' +
  '<text x="40" y="150" font-size="96" font-family="Arial">The code is 7421</text></svg>'

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
const RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
const DOCUMENT =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:body><w:p><w:r><w:t>The fruit is MANGO.</w:t></w:r></w:p></w:body></w:document>'

type Content = Buffer | Uint8Array | string

/** Writes every fixture that does not exist yet into tests/fixtures/generated and returns that folder. */
export async function generateFixtures(root: string = process.cwd()): Promise<string> {
  const dir = join(root, 'tests', 'fixtures', 'generated')
  mkdirSync(dir, { recursive: true })
  const make = async (name: string, build: () => Promise<Content> | Content): Promise<void> => {
    const file = join(dir, name)
    if (existsSync(file)) return
    writeFileSync(file, await build())
  }

  await make('red.png', () =>
    sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } }).png().toBuffer())
  await make('blue.jpg', () =>
    sharp({ create: { width: 4000, height: 3000, channels: 3, background: { r: 0, g: 0, b: 255 } } }).jpeg().toBuffer())
  await make('green.webp', () =>
    sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 0, g: 160, b: 0 } } }).webp().toBuffer())
  await make('yellow.gif', () =>
    sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 255, g: 220, b: 0 } } }).gif().toBuffer())
  await make('notes.txt', () => 'The password hint is OCTOPUS.')
  await make('text.pdf', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    page.drawText('The secret word is PELICAN.', { x: 50, y: 700, size: 24 })
    return doc.save()
  })
  await make('scanned.pdf', async () => {
    const png = await sharp(Buffer.from(SCANNED_SVG)).png().toBuffer()
    const doc = await PDFDocument.create()
    const img = await doc.embedPng(png)
    const page = doc.addPage([img.width, img.height])
    page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height })
    return doc.save()
  })
  await make('note.docx', async () => {
    const zip = new JSZip()
    zip.file('[Content_Types].xml', CONTENT_TYPES)
    zip.file('_rels/.rels', RELS)
    zip.file('word/document.xml', DOCUMENT)
    return zip.generateAsync({ type: 'nodebuffer' })
  })
  await make('binary.dat', () => {
    const b = Buffer.alloc(1024, 0x41)
    b[10] = 0
    return b
  })
  return dir
}

// vitest globalSetup
export default async function setup(): Promise<void> {
  await generateFixtures()
}
