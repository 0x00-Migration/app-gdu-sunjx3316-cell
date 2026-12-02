import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const project = fileURLToPath(new URL('../', import.meta.url))
const [template, css, bundle] = await Promise.all([
  readFile(path.join(project, 'index.html'), 'utf8'),
  readFile(path.join(project, 'src/style.css'), 'utf8'),
  Bun.build({ entrypoints: [path.join(project, 'src/main.js')], target: 'browser', format: 'iife' }),
])
if (!bundle.success) throw new AggregateError(bundle.logs, 'Could not bundle the user interface')
const js = await bundle.outputs[0].text()

// Keep the runtime's initial document self-contained. The source page still
// uses normal ES modules and a stylesheet for the standalone web preview.
const html = template
  .replace('<link rel="stylesheet" href="./src/style.css" />', () => '<style>' + css + '</style>')
  .replace('<script type="module" src="./src/main.js"></script>', () =>
    '<script>' + js.replace(/<\/script/gi, '<\\/script') + '</script>')

const output = path.join(project, 'dist')
await mkdir(output, { recursive: true })
await writeFile(path.join(output, 'index.html'), html)
await cp(path.join(project, 'vendor'), output, { recursive: true })
