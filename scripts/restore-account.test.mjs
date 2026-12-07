import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs/promises'
import path from 'node:path'
import JSZip from 'jszip'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { restoreAccount, rollbackAccount, main } from './restore-account.mjs'
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'st-stage-restore-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const dataDir = path.join(root, 'data'), target = path.join(dataDir, 'test-user'), archive = path.join(root, 'backup.zip')
  await fs.mkdir(target, { recursive: true }); await fs.writeFile(path.join(target, 'settings.json'), '{"old":true}'); await fs.writeFile(path.join(target, 'secrets.json'), 'current-secret'); await fs.writeFile(path.join(target, 'old-only.txt'), 'keep-in-backup')
  const zip = new JSZip(); zip.file('settings.json', JSON.stringify({ main_api: 'openai', username: 'Restored' })); zip.file('secrets.json', 'archive-secret'); zip.file('group chats/one.jsonl', '{"mes":"test"}\n'); zip.file('User Avatars/test.png', new Uint8Array([1, 2, 3]))
  await fs.writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  return { root, target, archive, dataDir, user: 'test-user' }
}
test('full account preview, replacement, retained secrets, and reversible rollback', async t => {
  const options = await fixture(t)
  const preview = await restoreAccount(options); assert.equal(preview.applied, false); assert.equal(await fs.readFile(path.join(options.target, 'settings.json'), 'utf8'), '{"old":true}')
  await assert.rejects(restoreAccount({ ...options, apply: true }), /server-stopped/)
  const result = await restoreAccount({ ...options, apply: true, serverStopped: true })
  assert.equal(result.applied, true); assert.ok(result.backup); assert.equal(await fs.readFile(path.join(options.target, 'secrets.json'), 'utf8'), 'current-secret')
  assert.equal(await fs.readFile(path.join(result.backup, 'old-only.txt'), 'utf8'), 'keep-in-backup')
  assert.equal((await fs.readFile(path.join(options.target, 'User Avatars/test.png'))).length, 3)
  const reverted = await rollbackAccount({ ...options, rollback: result.backup, apply: true, serverStopped: true })
  assert.equal(await fs.readFile(path.join(options.target, 'settings.json'), 'utf8'), '{"old":true}'); assert.ok(reverted.previousRestoredAccount)
})
test('explicit secrets restore and rejection of partial backups and unsafe targets', async t => {
  const options = await fixture(t)
  await assert.rejects(restoreAccount({ ...options, user: '../escape' }), /有效/)
  await restoreAccount({ ...options, includeSecrets: true, apply: true, serverStopped: true })
  assert.equal(await fs.readFile(path.join(options.target, 'secrets.json'), 'utf8'), 'archive-secret')
  const partial = new JSZip(); partial.file('settings.json', '{"extension_settings":{"regex":[]}}'); await fs.writeFile(options.archive, await partial.generateAsync({ type: 'nodebuffer' }))
  await assert.rejects(restoreAccount(options), /部分设置/)
})

test('report destinations cannot overwrite inputs or mutate account data, even in preview', async t => {
  const options = await fixture(t), originalZip = await fs.readFile(options.archive)
  const args = ['--archive', options.archive, '--data-dir', options.dataDir, '--user', options.user]
  for (const destination of [path.join(options.target, 'settings.json'), path.join(options.target, 'new-report.json'), options.archive]) {
    await assert.rejects(main([...args, '--report', destination]), /--report/)
  }
  await assert.rejects(main([...args, '--data-dir', path.parse(options.dataDir).root, '--report', path.join(options.root, 'root-report.json')]), /--report/)
  const existing = path.join(options.root, 'keep.json'); await fs.writeFile(existing, 'keep')
  await assert.rejects(main([...args, '--apply', '--server-stopped', '--report', existing]), /EEXIST/)
  assert.equal(await fs.readFile(existing, 'utf8'), 'keep')
  assert.equal(await fs.readFile(path.join(options.target, 'settings.json'), 'utf8'), '{"old":true}')
  assert.deepEqual(await fs.readFile(options.archive), originalZip)
  const linked = path.join(options.root, 'linked')
  await fs.symlink(options.target, linked, process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(main([...args, '--report', path.join(linked, 'report.json')]), /链接/)
  assert.equal((await fs.readdir(options.target)).includes('report.json'), false)
  const restored = await restoreAccount({ ...options, apply: true, serverStopped: true })
  await assert.rejects(main(['--rollback', restored.backup, '--data-dir', options.dataDir, '--user', options.user,
    '--apply', '--server-stopped', '--report', path.join(restored.backup, 'report.json')]), /--report/)
  assert.equal(JSON.parse(await fs.readFile(path.join(options.target, 'settings.json'), 'utf8')).username, 'Restored')
})

test('secret exclusion and local retention handle archive and filesystem case variants', async t => {
  const options = await fixture(t), zip = new JSZip()
  zip.file('settings.json', JSON.stringify({ main_api: 'openai', username: 'Restored' }))
  zip.file('SECRETS.JSON', 'archive-secret'); zip.file('Backups/SECRETS_MIGRATION_001.JSON', 'archived-old-secret')
  await fs.writeFile(options.archive, await zip.generateAsync({ type: 'nodebuffer' }))
  await fs.unlink(path.join(options.target, 'secrets.json'))
  const preview = await restoreAccount(options)
  assert.equal(preview.archiveSecretsSelected, false); assert.equal(preview.retainedSecrets, false)
  assert.deepEqual(preview.files.map(file => file.path), ['settings.json'])
  await restoreAccount({ ...options, apply: true, serverStopped: true })
  assert.deepEqual(await fs.readdir(options.target), ['settings.json'])
  await fs.writeFile(path.join(options.target, 'SECRETS.JSON'), 'local-secret')
  const retained = await restoreAccount({ ...options, apply: true, serverStopped: true })
  assert.equal(retained.retainedSecrets, true)
  assert.equal(await fs.readFile(path.join(options.target, 'secrets.json'), 'utf8'), 'local-secret')
  const explicit = await restoreAccount({ ...options, includeSecrets: true, apply: true, serverStopped: true })
  assert.equal(explicit.archiveSecretsSelected, true)
  assert.equal(await fs.readFile(path.join(options.target, 'SECRETS.JSON'), 'utf8'), 'archive-secret')
})

test('standalone bundled CLI previews, restores and rolls back outside the source checkout', async t => {
  const options = await fixture(t), run = promisify(execFile)
  const tool = path.join(options.root, 'tools', 'account-restore.cjs')
  await run(process.execPath, [fileURLToPath(new URL('./build-recovery-tool.mjs', import.meta.url)), '--output', tool])
  assert.match(await fs.readFile(path.join(options.root, 'tools', 'account-restore-NOTICES.txt'), 'utf8'), /jszip@3/)
  const args = ['--archive', options.archive, '--data-dir', options.dataDir, '--user', options.user]
  const invoke = async params => JSON.parse((await run(process.execPath, [tool, ...params], { cwd: options.root })).stdout)
  const report = path.join(options.root, 'preview.json')
  assert.equal((await invoke([...args, '--report', report])).applied, false)
  assert.equal(JSON.parse(await fs.readFile(report, 'utf8')).applied, false)
  const result = await invoke([...args, '--apply', '--server-stopped'])
  assert.equal(result.applied, true)
  assert.equal(await fs.readFile(path.join(options.target, 'secrets.json'), 'utf8'), 'current-secret')
  const receipt = JSON.parse(await fs.readFile(result.receipt, 'utf8'))
  assert.ok(receipt.rollback.includes(tool))
  await invoke(receipt.rollbackArgs)
  assert.equal(await fs.readFile(path.join(options.target, 'settings.json'), 'utf8'), '{"old":true}')
})
