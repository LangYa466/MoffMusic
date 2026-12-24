export function wave(seconds) {
  const size = seconds * 16000
  const data = Buffer.alloc(44 + size)
  data.write('RIFF')
  data.writeUInt32LE(size + 36, 4)
  data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(8000, 24)
  data.writeUInt32LE(16000, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(size, 40)
  for (let i = 0; i < size; i += 2) data.writeInt16LE(Math.round(500 * Math.sin(i * 0.13)), 44 + i)
  return data
}

export function serveWave(route, audio) {
  const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range)
  if (!range) return route.fulfill({ contentType: 'audio/wav', body: audio })
  const start = Number(range[1])
  const end = Math.min(Number(range[2] || audio.length - 1), audio.length - 1)
  return route.fulfill({
    status: 206,
    headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${audio.length}` },
    contentType: 'audio/wav',
    body: audio.subarray(start, end + 1),
  })
}
