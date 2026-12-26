// The viewBox is the shared coordinate system for drawing, gestures and draws.
export function mapViewport(svg, select) {
  const pointers = new Map()
  let frame, cx, cy, zoom, scale, tap
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
  const fitScale = () => Math.min(svg.clientWidth / frame.w, svg.clientHeight / frame.h)

  function update() {
    if (!frame || !svg.clientWidth || !svg.clientHeight) return
    scale = fitScale() * zoom
    const w = svg.clientWidth / scale
    const h = svg.clientHeight / scale
    const padX = Math.min(frame.w / 2, w * 0.42)
    const padY = Math.min(frame.h / 2, h * 0.42)
    cx = clamp(cx, frame.x + padX, frame.x + frame.w - padX)
    cy = clamp(cy, frame.y + padY, frame.y + frame.h - padY)
    svg.setAttribute('viewBox', [cx - w / 2, cy - h / 2, w, h].join(' '))
  }
  function fit(next = frame) {
    frame = next
    cx = frame.x + frame.w / 2
    cy = frame.y + frame.h / 2
    zoom = 1
    update()
  }
  function focus(store) {
    cx = store.x + store.w / 2
    cy = store.y + store.h / 2
    // Give a small shop enough screen space for its label, even on a dense floor.
    const target = Math.min(Math.min(210, svg.clientWidth * 0.55) / store.w, svg.clientHeight * 0.7 / store.h)
    if (fitScale()) zoom = clamp(target / fitScale(), 1, 8)
    update()
  }
  function move(factor, dx = 0, dy = 0, x = 0, y = 0) {
    const next = clamp(zoom * factor, 1, 8)
    cx += (x * (1 - zoom / next) - dx) / scale
    cy += (y * (1 - zoom / next) - dy) / scale
    zoom = next
    update()
  }
  function gesture() {
    const [a, b = a] = pointers.values()
    const rect = svg.getBoundingClientRect()
    return {
      x: (a.clientX + b.clientX - rect.left - rect.right) / 2,
      y: (a.clientY + b.clientY - rect.top - rect.bottom) / 2,
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    }
  }
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    tap = pointers.size ? null : e
    pointers.set(e.pointerId, e)
    svg.setPointerCapture(e.pointerId)
  })
  svg.addEventListener('click', (e) => {
    const id = e.target.closest('[data-store]')?.dataset.store
    if (id && e.detail === 0) select(id)
  })
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return
    if (tap && Math.hypot(e.clientX - tap.clientX, e.clientY - tap.clientY) < 5) return
    tap = null
    const prev = gesture()
    pointers.set(e.pointerId, e)
    const next = gesture()
    move(next.distance / prev.distance, next.x - prev.x, next.y - prev.y, next.x, next.y)
  })
  const release = (e) => {
    if (!pointers.delete(e.pointerId)) return
    const id = tap?.target.closest('[data-store]')?.dataset.store
    tap = null
    if (id && e.type === 'pointerup') select(id)
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) svg.addEventListener(type, release)
  svg.addEventListener('wheel', (e) => {
    e.preventDefault()
    const r = svg.getBoundingClientRect()
    move(Math.exp(-e.deltaY * 0.002), 0, 0, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
  }, { passive: false })
  svg.addEventListener('keydown', (e) => {
    const id = e.target.closest('[data-store]')?.dataset.store
    if (id && (e.key === 'Enter' || e.key === ' ')) select(id)
    else if (e.key === '+' || e.key === '=') move(1.5)
    else if (e.key === '-') move(1 / 1.5)
    else if (e.key === 'Home') fit()
    else if (e.key === 'ArrowLeft') move(1, 50)
    else if (e.key === 'ArrowRight') move(1, -50)
    else if (e.key === 'ArrowUp') move(1, 0, 50)
    else if (e.key === 'ArrowDown') move(1, 0, -50)
    else return
    e.preventDefault()
  })
  const resize = new ResizeObserver(update)
  resize.observe(svg)
  return {
    update, fit, focus, zoom: (factor) => move(factor), destroy: () => resize.disconnect(),
    bounds() {
      const { x, y, width, height } = svg.viewBox.baseVal
      const rect = svg.getBoundingClientRect()
      return {
        left: x + Math.max(0, -rect.left) / scale,
        top: y + Math.max(0, -rect.top) / scale,
        right: x + width - Math.max(0, rect.right - window.innerWidth) / scale,
        bottom: y + height - Math.max(0, rect.bottom - window.innerHeight) / scale,
      }
    },
  }
}
