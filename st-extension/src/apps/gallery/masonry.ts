import type { PhoneAppContext } from '../../../../core/phone-registry'
import type { Sprite, SpritePack } from '../../../../core/types'

export function createGalleryMasonry(ctx: PhoneAppContext, openManager: () => void) {
  const root = document.createElement('section'); root.className = 'so-gallery-browser'
  const title = document.createElement('h3'); title.textContent = '浏览图库'
  const search = document.createElement('input'); search.type = 'search'; search.placeholder = '搜索图片、角色或图包'; search.setAttribute('aria-label', '搜索图库')
  const filter = document.createElement('select'); filter.setAttribute('aria-label', '选择图包'); filter.append(new Option('全部图包', ''))
  const packs = ctx.getSettings().packs
  for (const pack of packs) filter.append(new Option(pack.name, pack.id))
  const count = document.createElement('p'), grid = document.createElement('div'), more = document.createElement('button')
  grid.className = 'so-gallery-masonry'; more.type = 'button'; more.textContent = '再显示 40 张'
  let limit = 40
  function preview(pack: SpritePack, sprite: Sprite) {
    ctx.openModal((body, close) => {
      const title = document.createElement('h3'), image = document.createElement('img'), error = document.createElement('p'), back = document.createElement('button'), manage = document.createElement('button')
      title.textContent = `${pack.name} · ${sprite.tag}`; image.src = sprite.url; image.alt = sprite.tag; image.className = 'so-gallery-preview'
      image.onerror = () => { image.hidden = true; error.textContent = '图片暂时无法加载，可到立绘包管理检查地址。' }
      back.type = manage.type = 'button'; back.textContent = '关闭预览'; back.onclick = close; manage.textContent = '管理图包'; manage.onclick = () => { close(); openManager() }
      body.append(title, image, error, back, manage)
    })
  }
  function render() {
    const query = search.value.trim().toLocaleLowerCase()
    const items = packs.filter(pack => !filter.value || pack.id === filter.value).flatMap(pack => pack.sprites.map(sprite => ({ pack, sprite })))
      .filter(({ pack, sprite }) => `${pack.name} ${pack.roleName || ''} ${sprite.tag}`.toLocaleLowerCase().includes(query))
    count.textContent = `${items.length} 张图片${items.length > limit ? `，已显示 ${limit} 张` : ''}`
    grid.replaceChildren(); more.hidden = items.length <= limit
    for (const { pack, sprite } of items.slice(0, limit)) {
      const tile = document.createElement('button'), image = document.createElement('img'), label = document.createElement('span')
      tile.type = 'button'; tile.className = 'so-gallery-tile'; tile.setAttribute('aria-label', `预览 ${pack.name} · ${sprite.tag}`)
      image.src = sprite.url; image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'
      label.textContent = `${sprite.tag} · ${pack.name}`
      image.onerror = () => { image.hidden = true; label.textContent = `${sprite.tag} · 图片暂不可用` }
      tile.append(image, label); tile.onclick = () => preview(pack, sprite); grid.append(tile)
    }
  }
  search.oninput = filter.onchange = () => { limit = 40; render() }
  more.onclick = () => { limit += 40; render() }
  root.append(title, search, filter, count, grid, more); render(); return root
}
