import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { readMp4Header, remoteBytes, type ReadBytes } from '../src/main/mp4Header'
import { box, mp4, serve, track, u32 } from './mp4Fixtures'

const dir = mkdtempSync(join(tmpdir(), 'snag-mp4-header-test-'))
const bin = process.env.SNAG_TEST_FFMPEG || resolve('build/tools/ffmpeg.exe')
afterAll(() => rmSync(dir, { recursive: true, force: true }))
afterEach(() => vi.unstubAllGlobals())

const bytesOf = (file: Buffer): ReadBytes => async (start, length) => {
  if (start >= file.length) throw new Error('past the end')
  return file.subarray(start, start + length)
}
const remote = (url: string): ReadBytes => remoteBytes(url, { Referer: 'https://site.test/' }, AbortSignal.timeout(5000))

describe('MP4 header', () => {
  it.skipIf(!existsSync(bin))('agrees with files FFmpeg writes', async () => {
    const make = (name: string, args: string[]): Buffer => {
      const out = join(dir, name)
      execFileSync(bin, ['-hide_banner', '-loglevel', 'error', '-nostdin',
        '-f', 'lavfi', '-i', 'testsrc2=size=90x160:rate=10:duration=1', ...args, out], { windowsHide: true, timeout: 20000 })
      return readFileSync(out)
    }
    const sound = ['-f', 'lavfi', '-i', 'sine=duration=1', '-c:a', 'aac', '-shortest']
    const h264 = await readMp4Header(bytesOf(make('h264.mp4', [...sound, '-c:v', 'libx264', '-pix_fmt', 'yuv420p'])))
    expect(h264).toMatchObject({ vcodec: 'avc1', acodec: 'mp4a', width: 90, height: 160 })
    expect(h264.duration).toBeCloseTo(1, 1)
    expect(await readMp4Header(bytesOf(make('vp9.mp4', ['-c:v', 'libvpx-vp9', '-movflags', '+faststart']))))
      .toMatchObject({ vcodec: 'vp09', acodec: 'none', width: 90, height: 160 })
    expect(await readMp4Header(bytesOf(make('sound.mp4', [...sound, '-map', '1:a']))))
      .toMatchObject({ vcodec: 'none', acodec: 'mp4a', width: null, height: null })
  })

  it('skips the tables of a long video instead of downloading them', async () => {
    const file = mp4([track('vide', 'avc1', 1920, 1080, 3_000_000), track('soun', 'mp4a', 0, 0, 900_000)])
    const requests = serve({ 'https://cdn.test/long.mp4': file })
    expect(await readMp4Header(remote('https://cdn.test/long.mp4')))
      .toMatchObject({ vcodec: 'avc1', acodec: 'mp4a', width: 1920, height: 1080 })
    expect(requests).toHaveLength(2)
    expect(requests[0].headers).toMatchObject({ Referer: 'https://site.test/', Range: 'bytes=0-65535' })
  })

  it('finds a header stored after the video, also behind a 64-bit size', async () => {
    const data = Buffer.alloc(200_000)
    const large = Buffer.concat([u32(1), Buffer.from('mdat'), u32(0, data.length + 16), data])
    for (const before of [box('mdat', data), large]) {
      serve({ 'https://cdn.test/late.mp4': mp4([track('vide', 'hvc1', 640, 360)], { before }) })
      expect(await readMp4Header(remote('https://cdn.test/late.mp4'))).toMatchObject({ vcodec: 'hvc1', acodec: 'none' })
    }
  })

  it('never reports a header it saw only in part as a silent video', async () => {
    const whole = mp4([track('vide', 'avc1', 640, 360, 100_000), track('soun', 'mp4a')])
    serve({ 'https://cdn.test/cut.mp4': whole.subarray(0, 90_000) })
    await expect(readMp4Header(remote('https://cdn.test/cut.mp4'))).rejects.toThrow()
  })

  it('leaves the length open when the file does not state it', async () => {
    for (const ticks of [0, 0xffffffff]) {
      const file = mp4([track('vide', 'avc1', 640, 360)], { ticks })
      expect((await readMp4Header(bytesOf(file))).duration).toBeNull()
    }
    expect((await readMp4Header(bytesOf(mp4([track('vide', 'avc1', 640, 360)], { ticks: 35_367 })))).duration).toBe(35.367)
  })

  it('reads from servers without range support, but not web pages, errors or redirects', async () => {
    const file = mp4([track('vide', 'avc1', 640, 360)])
    serve({ 'https://cdn.test/plain.mp4': file }, { ranges: false })
    expect((await readMp4Header(remote('https://cdn.test/plain.mp4'))).vcodec).toBe('avc1')

    const requests = serve({ 'https://cdn.test/page.mp4': Buffer.from('<!DOCTYPE html><title>Sign in</title>') })
    await expect(readMp4Header(remote('https://cdn.test/page.mp4'))).rejects.toThrow()
    await expect(readMp4Header(remote('https://cdn.test/gone.mp4'))).rejects.toThrow('HTTP 404')
    expect(requests.every((r) => r.redirect === 'error')).toBe(true)
  })

  it('stops at a damaged or endless header', async () => {
    // A box of size 0 runs to the end of the file, so nothing can follow it.
    const zeros = serve({ 'https://cdn.test/zeros.mp4': Buffer.alloc(200_000) })
    await expect(readMp4Header(remote('https://cdn.test/zeros.mp4'))).rejects.toThrow('No moov')
    expect(zeros).toHaveLength(1)
    await expect(readMp4Header(bytesOf(Buffer.concat([u32(4), Buffer.from('moov'), Buffer.alloc(32)])))).rejects.toThrow('Damaged')
    // Every box points another 100 KB further on.
    const scattered = Buffer.concat(Array.from({ length: 40 }, () => box('free', Buffer.alloc(100_000))))
    const requests = serve({ 'https://cdn.test/scattered.mp4': scattered })
    await expect(readMp4Header(remote('https://cdn.test/scattered.mp4'))).rejects.toThrow('too far apart')
    expect(requests.length).toBeLessThanOrEqual(10)
  })
})
