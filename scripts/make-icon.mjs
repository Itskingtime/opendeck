// scripts/make-icon.mjs : renders build/icon.svg to build/icon.png (512 x 512). Run: npm run icon
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(root, 'package.json'))
const sharp = require('sharp')
await sharp(join(root, 'build', 'icon.svg')).resize(512, 512).png().toFile(join(root, 'build', 'icon.png'))
console.log('build/icon.png written')
