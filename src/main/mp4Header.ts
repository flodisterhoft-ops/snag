// Reads what an MP4 holds from the file's own header, for sites that do not
// say. Plain parsing rather than FFmpeg: the Chrome button analyzes a video as
// soon as someone hovers over it, so these files come from any web page.

export interface Mp4Header {
  // The stream's own code, such as avc1, vp09 or mp4a; 'none' without that track.
  vcodec: string
  acodec: string
  width: number | null
  height: number | null
  duration: number | null
}

// The bytes from `start`, fewer than asked at the end of the file. Throws when
// they cannot be read: a header seen only in part must not pass for a file
// without sound.
export type ReadBytes = (start: number, length: number) => Promise<Buffer>

interface Box {
  type: string
  start: number
  end: number
}

// One box header at a time: the tables in between run to megabytes in a long
// video, and skipping them keeps this to a few small requests.
async function* boxes(read: ReadBytes, parent: Box): AsyncGenerator<Box> {
  let at = parent.start
  while (at + 8 <= parent.end) {
    const head = await read(at, 16)
    let size = head.readUInt32BE(0)
    let headerSize = 8
    if (size === 1) {
      size = Number(head.readBigUInt64BE(8))
      headerSize = 16
    } else if (size === 0) {
      size = parent.end - at // runs to the end of the file
    }
    if (size < headerSize) throw new Error('Damaged MP4 header')
    yield { type: head.toString('latin1', 4, 8), start: at + headerSize, end: at + size }
    at += size
  }
}

async function find(read: ReadBytes, parent: Box, ...path: string[]): Promise<Box> {
  let found = parent
  for (const type of path) {
    let next: Box | undefined
    for await (const box of boxes(read, found)) {
      if (box.type !== type) continue
      next = box
      break
    }
    if (!next) throw new Error(`No ${type} in this MP4`)
    found = next
  }
  return found
}

function movieSeconds(mvhd: Buffer): number | null {
  const long = mvhd[0] === 1
  const scale = mvhd.readUInt32BE(long ? 20 : 12)
  const ticks = long ? Number(mvhd.readBigUInt64BE(24)) : mvhd.readUInt32BE(16)
  // Zero in a fragmented file, all ones when the length is not known.
  const stated = ticks > 0 && ticks < (long ? 2 ** 63 : 0xffffffff)
  return stated && scale > 0 ? ticks / scale : null
}

export async function readMp4Header(read: ReadBytes): Promise<Mp4Header> {
  const header: Mp4Header = { vcodec: 'none', acodec: 'none', width: null, height: null, duration: null }
  const moov = await find(read, { type: 'file', start: 0, end: Number.MAX_SAFE_INTEGER }, 'moov')
  for await (const box of boxes(read, moov)) {
    if (box.type === 'mvhd') header.duration = movieSeconds(await read(box.start, 32))
    if (box.type !== 'trak') continue
    const media = await find(read, box, 'mdia')
    const handler = await find(read, media, 'hdlr')
    const kind = (await read(handler.start + 8, 4)).toString('latin1')
    if (kind !== 'vide' && kind !== 'soun') continue
    // The first stream description follows the box's version and entry count.
    const descriptions = await find(read, media, 'minf', 'stbl', 'stsd')
    const entry = await read(descriptions.start + 8, 36)
    const codec = entry.toString('latin1', 4, 8).trim()
    if (kind === 'soun') {
      if (header.acodec === 'none') header.acodec = codec
    } else if (header.vcodec === 'none') {
      header.vcodec = codec
      header.width = entry.readUInt16BE(32)
      header.height = entry.readUInt16BE(34)
    }
    if (header.vcodec !== 'none' && header.acodec !== 'none') break
  }
  return header
}

const WINDOW = 64 * 1024
const MAX_REQUESTS = 10

async function fetchWindow(
  url: string,
  headers: Record<string, string>,
  start: number,
  signal: AbortSignal
): Promise<Buffer> {
  // No redirects: a page could use one to point Snag at a device on the
  // user's own network. yt-dlp has already followed those a site needs.
  const res = await fetch(url, {
    headers: { ...headers, Range: `bytes=${start}-${start + WINDOW - 1}` },
    redirect: 'error',
    signal
  })
  // A server without range support answers 200 with the file from its start.
  if (!res.body || !(res.status === 206 || (res.status === 200 && start === 0))) {
    await res.body?.cancel()
    throw new Error(`HTTP ${res.status}`)
  }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < WINDOW) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.length
  }
  await reader.cancel()
  return Buffer.concat(chunks)
}

export function remoteBytes(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal
): ReadBytes {
  let from = 0
  let bytes: Buffer = Buffer.alloc(0)
  let requests = 0
  return async (start, length) => {
    if (start < from || start + length > from + bytes.length) {
      if (++requests > MAX_REQUESTS) throw new Error('This MP4 header is spread too far apart')
      bytes = await fetchWindow(url, headers, start, signal)
      from = start
    }
    return bytes.subarray(start - from, start - from + length)
  }
}
