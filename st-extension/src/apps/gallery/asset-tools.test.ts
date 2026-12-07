import { expect, it } from 'vitest'
import { hostingBase, migrationFiles, opaqueBounds } from './asset-tools'
it('preserves soft alpha edges and identifies fully transparent images', () => {
  const pixels = new Uint8ClampedArray(4 * 4 * 4); pixels[(1 * 4 + 1) * 4 + 3] = 1; pixels[(2 * 4 + 2) * 4 + 3] = 255
  expect(opaqueBounds(pixels, 4, 4)).toEqual({ x: 1, y: 1, width: 2, height: 2 })
  expect(opaqueBounds(new Uint8ClampedArray(16), 2, 2)).toBeUndefined()
})
it('deduplicates migration files while preserving all named expressions and omitting source credentials', async () => {
  const data = 'data:image/png;base64,AQID', pack = { id: 'p', name: 'Pack', sprites: [{ tag: 'a', url: 'https://image.test/a?token=PRIVATE' }, { tag: 'b', url: '/user/images/b' }] }
  const files = await migrationFiles(pack, [{ index: 0, tag: 'a', data }, { index: 1, tag: 'b', data }], false)
  expect(files.filter(file => file.path.startsWith('images/'))).toHaveLength(1)
  expect(JSON.parse(String(files[0].data)).sprites).toHaveLength(2)
  expect(JSON.stringify(files)).not.toContain('PRIVATE')
  await expect(migrationFiles(pack, [{ index: 0, tag: 'a', error: 'broken' }], false)).rejects.toThrow('未读取')
})
it('accepts a host directory and rejects embedded credentials and query strings', () => {
  expect(hostingBase('https://assets.test/my-pictures')).toBe('https://assets.test/my-pictures/')
  for (const value of ['javascript:alert(1)', 'https://user:key@assets.test/', 'https://assets.test/?key=value']) expect(() => hostingBase(value)).toThrow()
})
