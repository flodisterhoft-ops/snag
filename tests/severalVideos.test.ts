import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RawFormat, RawInfo } from '../src/main/metadata'
import type { FormatSelection } from '../src/renderer/src/components/FormatPicker'
import type { DownloadRequest, MediaInfo } from '../src/shared/types'
import { mp4, serve, track } from './mp4Fixtures'
import { chromeFunction, matchBoth } from './pickers'

vi.mock('electron', () => ({ app: { getPath: () => 'C:\\SnagTest', on: () => {} }, BrowserWindow: {}, shell: {} }))
const ytdlp = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../src/main/ytdlp', async (original) => ({
  ...(await original<typeof import('../src/main/ytdlp')>()),
  locateYtdlp: () => null,
  runYtdlpJson: ytdlp.run
}))

import { buildDownloadArgs } from '../src/main/args'
import { requestFromBody } from '../src/main/localApi'
import { analyze } from '../src/main/metadata'
import { sanitizeSettings } from '../src/main/settings'
import { cleanYtdlpError, onlyPhotosFailed, readableVideos } from '../src/main/ytdlp'
import { selectionFor, streamRequest } from '../src/renderer/src/components/FormatPicker'

afterEach(() => vi.unstubAllGlobals())

const POST = 'https://www.instagram.com/p/POST/'
const h264 = mp4([track('vide', 'avc1', 720, 1280), track('soun', 'mp4a')], { ticks: 6_500 })
const stream = (format_id: string, fields: Partial<RawFormat>): RawFormat =>
  ({ format_id, url: `https://cdn.test/${format_id}`, ext: 'mp4', protocol: 'https', ...fields })

// A video of an Instagram post: one complete file and streams of its own.
function slide(playlist_index: number, height = 1920): RawInfo {
  const n = playlist_index
  return {
    id: `slide${n}`, title: 'Video by someone', extractor_key: 'Instagram', webpage_url: POST, playlist_index,
    formats: [
      stream(`${n}-file`, {}),
      stream(`${n}-sound`, { ext: 'm4a', container: 'm4a_dash', vcodec: 'none', acodec: 'mp4a.40.5', abr: 58 }),
      stream(`${n}-${height}`, { container: 'mp4_dash', width: (height * 9) / 16, height, vcodec: 'vp09.00', acodec: 'none' })
    ]
  }
}
const files = Object.fromEntries([1, 2, 3, 4].map((n) => [`https://cdn.test/${n}-file`, h264]))

function read(raw: RawInfo, link = POST): Promise<MediaInfo> {
  serve(files)
  ytdlp.run.mockReset().mockResolvedValue(raw)
  return analyze(link)
}
const post = (...entries: (RawInfo | null)[]): RawInfo => ({ id: 'POST', webpage_url: POST, entries })

describe('a post with several videos', () => {
  it('offers each video, by its place among the photos', async () => {
    const info = await read(post(null, slide(2), slide(3), null))
    expect(info.items?.map((v) => [v.id, v.item, v.title, v.url])).toEqual([
      ['slide2', 2, 'Video by someone (2)', POST],
      ['slide3', 3, 'Video by someone (3)', POST]
    ])
    expect(info.items?.map((v) => v.durationString)).toEqual(['0:07', '0:07'])
    expect(info).toMatchObject({ id: 'slide2', item: 2 })
    expect(info.moreItems).toBeUndefined()
  })

  it('starts on the slide in the address', async () => {
    const info = await read(post(slide(1), slide(2)), `${POST}?img_index=2`)
    expect(info.id).toBe('slide2')
    expect(info.items).toHaveLength(2)
  })

  it('shows the only video of a post as an ordinary one', async () => {
    const info = await read(post(null, slide(2)))
    expect(info).toMatchObject({ id: 'slide2', item: 2, title: 'Video by someone' })
    expect(info.items).toBeUndefined()
  })

  it('says so when there is no video, and when the page has more than were read', async () => {
    await expect(read(post(null, null))).rejects.toThrow('No video was found at this link.')
    expect((await read({ ...post(slide(1), slide(2)), playlist_count: 29 })).moreItems).toBe(true)
  })

  it("keeps a YouTube video's own address, in a page and in a playlist", async () => {
    const video = (id: string): RawInfo => ({
      id, title: id, extractor_key: 'Youtube', webpage_url: `https://www.youtube.com/watch?v=${id}`, playlist_index: 1,
      formats: [stream('137', { height: 1080, vcodec: 'avc1', acodec: 'none' })]
    })
    const page = await read({ id: 'page', webpage_url: 'https://news.test/', entries: [video('a'), video('b')] }, 'https://news.test/')
    expect(page.items?.map((v) => [v.url, v.item])).toEqual([
      ['https://www.youtube.com/watch?v=a', undefined], ['https://www.youtube.com/watch?v=b', undefined]
    ])
    // A channel nests its videos one level deeper.
    const channel = 'https://www.youtube.com/@someone'
    expect((await read({ id: 'c', entries: [{ id: 'tab', entries: [video('new')] }] }, channel)).url).toMatch(/v=new$/)
  })

  it('reads all of an Instagram post, but only the first video of a YouTube playlist', async () => {
    const limit = async (link: string) => {
      await read(slide(1), link)
      const args = ytdlp.run.mock.calls[0][0] as string[]
      return args[args.indexOf('--playlist-items') + 1]
    }
    expect(await limit(POST)).toBe('1:20')
    expect(await limit('https://news.test/')).toBe('1:10')
    expect(await limit('https://www.youtube.com/playlist?list=PL1')).toBe('1:1')
  })
})

describe('the same choice for every video of a post', () => {
  it('uses the streams each video has, at the nearest quality below', async () => {
    const [first, second] = (await read(post(slide(1), slide(2, 1280)))).items!
    expect(matchBoth(first, 1080, 'mp4')?.video.formatId).toBe('1-1920')
    expect(matchBoth(second, 1080, 'mp4')?.video).toMatchObject({ formatId: '2-file', vcodec: 'H.264' })
    expect(matchBoth(second, 1080, 'mkv')?.container).toBe('mkv')
    // Below everything it has, a video still gets its smallest; without the
    // file type, the recommended one.
    expect(matchBoth(first, 480, 'mp4')?.video.formatId).toBe('1-file')
    expect(matchBoth(first, 1080, 'webm')).toMatchObject({ container: 'mp4', video: { formatId: '1-1920' } })
  })

  it('turns into one request per video, sound included', async () => {
    const [, second] = (await read(post(slide(1), slide(2)))).items!
    const settings = sanitizeSettings({})
    const like: FormatSelection = {
      kind: 'video', videoFormatId: '1-1920', audioFormatId: '1-sound', mergeContainer: 'mkv',
      selectionLabel: '1080p · MKV', lines: 1080, languages: ['__default__'], valid: true
    }
    expect(streamRequest(second, selectionFor(second, like, settings))).toMatchObject({
      url: POST, playlistItem: 2, title: 'Video by someone (2)',
      videoFormatId: '2-1920', audioFormatId: '2-sound', mergeContainer: 'mkv', selectionLabel: '1080p · MKV'
    })
    const audio = selectionFor(second, { ...like, kind: 'audio', audioOutputFormat: 'mp3' }, settings)
    expect(audio).toMatchObject({ valid: true, audioFormatId: '2-sound', audioOutputFormat: 'mp3' })
    expect(selectionFor({ ...second, audioGroups: [] }, { ...like, kind: 'audio' }, settings).valid).toBe(false)
  })

  it('keeps every chosen language of a dubbed video', () => {
    const choice = { kind: 'video', audioFormatId: '140-1', audioFormatIds: ['140-1', '140-2'] } as FormatSelection
    expect(streamRequest({} as MediaInfo, choice).audioFormatIds).toEqual(['140-1', '140-2'])
  })
})

describe('downloading a video of a post', () => {
  const settings = sanitizeSettings({ filenameTemplate: '%(title)s' })
  const args = (fields: Partial<DownloadRequest>, template = settings.filenameTemplate) =>
    buildDownloadArgs(
      { url: POST, title: '', thumbnail: null, kind: 'video', saveDir: 'C:\\Videos', selectionLabel: '', ...fields },
      { ...settings, filenameTemplate: template }, { ffmpegLocation: null }
    )
  const name = (list: string[]) => list[list.indexOf('-o') + 1].split(/[\\/]/).pop()

  it('asks yt-dlp for that one', () => {
    const one = args({ playlistItem: 3 })
    expect(one[one.indexOf('--playlist-items') + 1]).toBe('3')
    expect(one).toContain('--no-playlist')
    expect(args({})).not.toContain('--playlist-items')
  })

  it('names files apart where a site gives many videos the same title', () => {
    expect(name(args({}))).toBe('%(title)s [%(id)s].%(ext)s')
    expect(name(args({ url: 'https://x.com/a/status/1', playlistItem: 2 }))).toBe('%(title)s [%(id)s].%(ext)s')
    expect(name(args({}, '%(id)s - %(title)s'))).toBe('%(id)s - %(title)s.%(ext)s')
    expect(name(args({ url: 'https://www.youtube.com/watch?v=abc' }))).toBe('%(title)s.%(ext)s')
    expect(name(args({ section: { start: 1, end: 2, precise: false } }))).toBe('%(title)s [%(id)s] [%(section_start)d-%(section_end)d].%(ext)s')
  })

  it('does not take the photos of a post for a failure', () => {
    const photo = 'ERROR: [Instagram] abc: No video formats found!; please report this issue on  https://github.com/x'
    expect(onlyPhotosFailed(`${photo}\r\n${photo}\r\n`)).toBe(true)
    expect(onlyPhotosFailed(`${photo}\nERROR: unable to download video data: HTTP Error 403: Forbidden`)).toBe(false)
    expect(onlyPhotosFailed('')).toBe(false)
    expect(cleanYtdlpError(photo)).toBe('No video was found at this link.')
    expect(readableVideos('{"entries": [null, {"id": "a"}]}')).toEqual({ entries: [null, { id: 'a' }] })
    for (const nothing of ['{"entries": [null]}', '{"id": "a"}', 'null', '', undefined]) expect(readableVideos(nothing)).toBeNull()
  })
})

describe("Chrome's button on a post", () => {
  it('reads the post from a link, whichever way it is written', () => {
    const post = chromeFunction<(href: string | null) => string | null>('instagramPost')
    expect(post('/reels/DZd_-O1/')).toBe('https://www.instagram.com/reels/DZd_-O1/')
    expect(post('/some.one/p/BQ0/')).toBe('https://www.instagram.com/p/BQ0/')
    expect(post('https://www.instagram.com/p/BQ0/?img_index=2')).toBe('https://www.instagram.com/p/BQ0/')
    expect(post('/p/BQ0/liked_by/')).toBe('https://www.instagram.com/p/BQ0/')
    for (const other of ['/', '/some.one/', '/reels/', '/reels/audio/123/', '/explore/', 'https://ad.test/p/BQ0/', null]) {
      expect(post(other)).toBeNull()
    }
  })

  it('opens on the video it was clicked on', () => {
    type Item = { id: string; item: number; durationSeconds: number }
    const pick = chromeFunction<(items: Item[], video: Partial<HTMLVideoElement>, slide: number) => Item>('clickedVideo')
    const items = [
      { id: '1578400766095654915', item: 1, durationSeconds: 6.006 }, { id: '1578391494028890119', item: 2, durationSeconds: 6.006 },
      { id: 'DFpGkXqu_3h', item: 16, durationSeconds: 15.091 }
    ]
    const chosen = (video: Partial<HTMLVideoElement>, slide = 0) => pick(items, video, slide).item
    // X shows these two in another order than yt-dlp lists them, both 6 s long.
    expect(chosen({ duration: 6.016, poster: 'https://pbs.twimg.com/amplify_video_thumb/1578391494028890119/img/dkr.jpg' })).toBe(2)
    expect(chosen({ duration: 14.975, poster: '' })).toBe(16)
    expect(chosen({ duration: 6.016, poster: '' }, 2)).toBe(2)
    expect(chosen({ duration: NaN }, 16)).toBe(16)
    expect(chosen({})).toBe(1)
  })

  it('asks the app for that video, by a place in the post and nothing else', () => {
    const from = (playlistItem: unknown) =>
      requestFromBody({ url: POST, title: 'Video by someone (2)', kind: 'video', videoFormatId: '2-file', mergeContainer: 'mp4', playlistItem })
    expect(from(2)).toMatchObject({ url: POST, playlistItem: 2, videoFormatId: '2-file', mergeContainer: 'mp4' })
    for (const other of [undefined, null, 0, -1, 1.5, 1000, '1:5', '2 --exec calc', {}]) expect(from(other)?.playlistItem).toBeUndefined()
  })
})
