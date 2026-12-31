import { vi } from 'vitest'

// Minimal MP4 files and a stand-in for the servers that hold them.

export function u32(...values: number[]): Buffer {
  const out = Buffer.alloc(values.length * 4)
  values.forEach((value, i) => out.writeUInt32BE(value, i * 4))
  return out
}

export function box(type: string, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body])
}

/** `table` is the size of the sample table that follows the description. */
export function track(kind: 'vide' | 'soun', codec: string, width = 0, height = 0, table = 0): Buffer {
  const entry = Buffer.alloc(86)
  entry.writeUInt32BE(entry.length, 0)
  entry.write(codec, 4, 'latin1')
  entry.writeUInt16BE(width, 32)
  entry.writeUInt16BE(height, 34)
  return box('trak',
    box('tkhd', Buffer.alloc(84)),
    box('mdia',
      box('mdhd', Buffer.alloc(24)),
      box('hdlr', u32(0, 0), Buffer.from(kind), Buffer.alloc(13)),
      box('minf', box('stbl', box('stsd', u32(0, 1), entry), box('stsz', Buffer.alloc(table))))))
}

interface Mp4Options { ticks?: number; before?: Buffer }

export function mp4(tracks: Buffer[], { ticks = 12_000, before = Buffer.alloc(0) }: Mp4Options = {}): Buffer {
  const mvhd = box('mvhd', u32(0, 0, 0, 1000, ticks), Buffer.alloc(80))
  return Buffer.concat([box('ftyp', Buffer.from('isom')), before, box('moov', mvhd, ...tracks)])
}

/** Replaces `fetch` until vi.unstubAllGlobals(); returns the requests it gets. */
export function serve(files: Record<string, Buffer>, { ranges = true } = {}) {
  const requests: Array<{ url: string; headers: Record<string, string>; redirect?: string }> = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>
    requests.push({ url, headers, redirect: init.redirect })
    const file = files[url]
    if (!file) return new Response(null, { status: 404 })
    if (!ranges) return new Response(new Uint8Array(file))
    const [start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range)!.slice(1).map(Number)
    if (start >= file.length) return new Response(null, { status: 416 })
    return new Response(new Uint8Array(file.subarray(start, end + 1)), { status: 206 })
  })
  return requests
}
