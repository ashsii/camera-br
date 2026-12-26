// Canvas applies phone orientation. Drop APP/COM segments after encoding,
// including any colour profile or EXIF the browser added.
function strip(data) {
  let i = 2
  const parts = [data.slice(0, 2)]
  while (i < data.length && data[i] === 255) {
    const marker = data[i + 1]
    if (marker === 0xda) return new Blob([...parts, data.slice(i)], { type: 'image/jpeg' })
    const size = 2 + data[i + 2] * 256 + data[i + 3]
    if (!(marker >= 224 && marker <= 239) && marker !== 254) parts.push(data.slice(i, i + size))
    i += size
  }
  throw Error('Cannot encode this photo. Try another.')
}
export async function compress(file, icon) {
  if (!file || file.size > 35000000) throw Error('Choose a photo under 35 MB.')
  const img = new Image()
  img.src = URL.createObjectURL(file)
  try {
    await img.decode()
  } catch {
    throw Error('Cannot open that photo. Try taking a JPEG instead.')
  } finally {
    URL.revokeObjectURL(img.src)
  }
  const canvas = document.createElement('canvas')
  for (const limit of icon ? [400, 300] : [1280, 960, 720]) {
    const scale = Math.min(1, limit / Math.max(img.naturalWidth, img.naturalHeight))
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.85, 0.72, 0.6]) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob && blob.size <= 350000) return strip(new Uint8Array(await blob.arrayBuffer()))
    }
  }
  throw Error('Could not resize photo. Try another.')
}
export async function getJSON(url, init = {}) {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(24000) })
  const data = await r.json()
  if (!r.ok) throw Object.assign(Error(data.error || 'Request failed.'), { status: r.status })
  return data
}
