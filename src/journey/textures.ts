import * as THREE from 'three'

export function glowSprite(inner: string, outer = 'rgba(0,0,0,0)') {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128)
  g.addColorStop(0, inner); g.addColorStop(.25, inner.replace(/[\d.]+\)$/, '0.45)')); g.addColorStop(1, outer)
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

export type Badge = { name: string; ring: string; icon?: { path: string; color: string } | null; src?: string }

/* Round logo badge. An image logo is drawn in as soon as it has loaded. */
export function badgeTexture({ name, ring, icon, src }: Badge) {
  const c = document.createElement('canvas'); c.width = c.height = 128
  const ctx = c.getContext('2d')!
  ctx.beginPath(); ctx.arc(64, 64, 58, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill()
  ctx.lineWidth = 7; ctx.strokeStyle = ring; ctx.stroke()
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
  if (icon) {
    ctx.save(); ctx.translate(30, 30); ctx.scale(68 / 24, 68 / 24); ctx.fillStyle = icon.color; ctx.fill(new Path2D(icon.path)); ctx.restore()
  } else if (src) {
    const img = new Image()
    img.onload = () => { const k = 66 / Math.max(img.width, img.height); ctx.drawImage(img, 64 - img.width * k / 2, 64 - img.height * k / 2, img.width * k, img.height * k); tex.needsUpdate = true }
    img.src = src
  } else {
    const text = name.length > 4 ? name.slice(0, 3) : name
    ctx.fillStyle = '#16213e'; ctx.font = `600 ${text.length > 3 ? 30 : 36}px "Space Grotesk", Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, 64, 67)
  }
  return tex
}
