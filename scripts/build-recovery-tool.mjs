import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
const root = fileURLToPath(new URL('..', import.meta.url))
const index = process.argv.indexOf('--output')
if (index < 0 || !process.argv[index + 1]) throw new Error('Provide --output <account-restore.cjs>')
const outfile = path.resolve(process.argv[index + 1])
await mkdir(path.dirname(outfile), { recursive: true })
const result = await build({
  stdin: { contents: "import { main } from './scripts/restore-account.mjs'; main().catch(error => { console.error(error.message); process.exitCode = 1; });", resolveDir: root, sourcefile: 'account-restore-entry.js' },
  bundle: true, platform: 'node', format: 'cjs', target: 'node20', outfile, metafile: true, define: { 'import.meta.url': '""' },
  banner: { js: '// st-stage offline account recovery. Run with Node.js 20+. See BACKUP-RESTORE.md and account-restore-NOTICES.txt.' },
})
const packages = new Map()
for (const input of Object.keys(result.metafile.inputs).filter(input => input.includes('node_modules/'))) {
  let directory = path.dirname(path.resolve(input))
  while (directory !== path.dirname(directory)) {
    const files = await readdir(directory)
    if (files.includes('package.json')) {
      if (!packages.has(directory)) {
        const pkg = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'))
        const licenses = files.filter(file => /^(licen[sc]e|copying)(\.|$)/i.test(file))
        const notices = await Promise.all(licenses.map(async file => `${file}\n${await readFile(path.join(directory, file), 'utf8')}`))
        packages.set(directory, `${pkg.name}@${pkg.version} (${pkg.license ?? 'see notices'})\n${notices.join('\n\n')}`)
      }
      break
    }
    directory = path.dirname(directory)
  }
}
await writeFile(path.join(path.dirname(outfile), 'account-restore-NOTICES.txt'), 'Bundled dependency notices. The project license is unchanged.\n\n' + [...packages.values()].join('\n\n--------------------\n\n'))
console.log('Built standalone recovery tool: ' + outfile)
