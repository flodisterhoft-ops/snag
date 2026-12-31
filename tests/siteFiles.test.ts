import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildVideoSelector } from '../src/main/args'
import {
  describeFiles, parseAudioGroups, parseVideoFormats, pickPreview, type RawFormat
} from '../src/main/metadata'
import { containerCellHint } from '../src/renderer/src/components/FormatPicker'
import { isVideoOnlySource } from '../src/shared/container'
import type { MediaInfo } from '../src/shared/types'
import { mp4, serve, track } from './mp4Fixtures'
import { checkBoth } from './pickers'

afterEach(() => vi.unstubAllGlobals())

const CDN = 'https://cdn.test/'
const h264WithSound = mp4([track('vide', 'avc1', 720, 1280), track('soun', 'mp4a')], { ticks: 35_367 })
const h264Silent = mp4([track('vide', 'avc1', 720, 1280)])

const file = (format_id: string, fields: Partial<RawFormat> = {}): RawFormat =>
  ({ format_id, url: `${CDN}${format_id}`, ext: 'mp4', protocol: 'https', ...fields })
const dash = (format_id: string, width: number, height: number, vcodec: string, tbr: number): RawFormat =>
  file(format_id, { container: 'mp4_dash', width, height, vcodec, acodec: 'none', tbr })
const dashAudio = file('dash-a', { ext: 'm4a', container: 'm4a_dash', vcodec: 'none', acodec: 'mp4a.40.5', abr: 58 })

// What yt-dlp lists for a 2026 reel: every separate stream is VP9.
const reel = [
  dashAudio,
  dash('dash-720v', 720, 1280, 'vp09.00.31.08', 1403),
  dash('dash-1080v', 1080, 1920, 'vp09.00.40.08', 1915)
]

async function analyze(formats: RawFormat[], extractor_key = 'Instagram', duration?: number) {
  const raw = await describeFiles({ id: 'x', extractor_key, formats, duration })
  const { groups, multiLanguage } = parseAudioGroups(raw.formats!, null)
  return {
    durationSeconds: raw.duration ?? null,
    previewHasAudio: pickPreview(raw.formats!).hasAudio,
    videoFormats: parseVideoFormats(raw.formats!, extractor_key),
    audioGroups: groups,
    hasMultipleAudioLanguages: multiLanguage
  } as MediaInfo
}

describe('files a site does not describe', () => {
  it('offers a signed-out reel as MP4, in H.264 at the quality that has it', async () => {
    // Three entries, one address, no codec, size or length.
    const listed = ['1', '2', '3'].map((id) => file(id, { url: `${CDN}reel.mp4` }))
    const requests = serve({ [`${CDN}reel.mp4`]: h264WithSound })
    const info = await analyze([...listed, ...reel])
    expect(requests).toHaveLength(1)
    expect(checkBoth(info, 1920, 'mp4')).toMatchObject({ video: { formatId: 'dash-1080v', vcodec: 'VP9' }, audioTracks: [{ formatId: 'dash-a' }] })
    expect(checkBoth(info, 1280, 'mp4')).toMatchObject({ video: { formatId: '1', vcodec: 'H.264', acodec: 'AAC' }, audioTracks: [] })
    expect(checkBoth(info, 1920, 'mkv')?.video.formatId).toBe('dash-1080v')
    expect(checkBoth(info, 1280, 'mkv')?.video.formatId).toBe('dash-720v')
    expect(checkBoth(info, 1920, 'webm')).toBeNull()
    expect(info.durationSeconds).toBe(35.367)
    expect(info.previewHasAudio).toBe(true)
  })

  it('does not take the codec label of a signed-in reel for the contents of its complete files', async () => {
    const listed = ['v-0', 'v-1', 'v-2'].map((id) =>
      file(id, { url: `${CDN}reel.mp4`, width: 720, height: 1280, vcodec: 'vp09.00.31.08' }))
    serve({ [`${CDN}reel.mp4`]: h264WithSound })
    const info = await analyze([...reel, ...listed], 'Instagram', 40)
    expect(checkBoth(info, 1280, 'mp4')?.video).toMatchObject({ formatId: 'v-0', vcodec: 'H.264', isProgressive: true })
    expect(info.durationSeconds).toBe(40)
  })

  it('keeps a silent reel labelled as video only', async () => {
    serve({ [`${CDN}1`]: h264Silent })
    const info = await analyze([file('1'), ...reel.slice(1)])
    expect(isVideoOnlySource(info)).toBe(true)
    expect(checkBoth(info, 1280, 'mp4')?.video.formatId).toBe('1')
    expect(checkBoth(info, 1920, 'mp4')?.video.formatId).toBe('dash-1080v')
  })

  it('describes Facebook files and bare links the same way', async () => {
    serve({ [`${CDN}sd`]: h264WithSound, [`${CDN}clip.mp4`]: h264WithSound })
    const facebook = await analyze([file('sd')], 'Facebook', 131)
    expect(checkBoth(facebook, 1280, 'mp4')?.video.formatId).toBe('sd')
    expect(facebook.audioGroups).toHaveLength(1)
    const link = await analyze([file('clip.mp4', { vcodec: undefined })], 'Generic')
    expect(checkBoth(link, 1280, 'mp4')?.video).toMatchObject({ vcodec: 'H.264', acodec: 'AAC' })
  })

  it('still offers MP4 when the header cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    serve({})
    const info = await analyze([file('1'), ...reel])
    expect(info.videoFormats.map((f) => f.formatId)).toEqual(['dash-1080v', 'dash-720v'])
    expect(checkBoth(info, 1920, 'mp4')?.video.formatId).toBe('dash-1080v')
    expect(checkBoth(info, 1280, 'mp4')?.video.formatId).toBe('dash-720v')
  })

  it('reads nothing it does not need, and nothing over plain http', async () => {
    const requests = serve({})
    await analyze([file('http-832', { width: 640, height: 360, tbr: 832 })], 'Twitter')
    await analyze([file('h264_540p', { width: 576, height: 1024, vcodec: 'h264', acodec: 'aac' })], 'TikTok')
    await analyze([file('0', { url: 'http://192.168.1.1/clip.mp4', protocol: 'http' })], 'Generic')
    await analyze([file('0', { ext: 'webm' }), file('1', { protocol: 'm3u8_native' })], 'Generic')
    await analyze(reel)
    expect(requests).toEqual([])
  })
})

describe('VP9 in an MP4', () => {
  it('is only for sites that store it that way, so YouTube keeps its choices', async () => {
    const youtube = await analyze([
      file('140', { ext: 'm4a', container: 'm4a_dash', vcodec: 'none', acodec: 'mp4a.40.2', abr: 129 }),
      file('251', { ext: 'webm', container: 'webm_dash', vcodec: 'none', acodec: 'opus', abr: 130 }),
      { ...dash('313', 3840, 2160, 'vp09.00.50.08', 9000), ext: 'webm', container: 'webm_dash', filesize: 7e8 },
      { ...dash('625', 3840, 2160, 'vp09.00.50.08', 15000), container: undefined, protocol: 'm3u8_native' }
    ], 'Youtube')
    expect(checkBoth(youtube, 2160, 'mp4')).toBeNull()
    expect(checkBoth(youtube, 2160, 'webm')?.video.formatId).toBe('313')
  })

  it('reaches yt-dlp as the exact streams that were chosen', () => {
    const selector = buildVideoSelector({ videoFormatId: 'dash-1080v', audioFormatId: 'dash-a' }, 'mp4').split('/')
    expect(selector[1]).toBe('dash-1080v+dash-a')
    expect(buildVideoSelector({ videoFormatId: '1' }, 'mp4').split('/')[2]).toBe('1')
  })

  it('says who may not be able to play it', () => {
    expect(containerCellHint({ vcodec: 'VP9' }, 'recommended', '')).toMatch(/^VP9: plays on Windows, Android .* iPhones/)
  })
})
