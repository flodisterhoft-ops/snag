import { execFile } from 'child_process'
import { promisify } from 'util'
import { isLevelledAudio, shortSide } from '@shared/container'
import { formatDuration } from '@shared/format'
import { languageLabel } from '@shared/languages'
import { YOUTUBE_CLIENT_ARGS, YOUTUBE_FAST_CLIENT_ARGS, isInstagramUrl, isYouTubeUrl } from './args'
import { AnalysisCache } from './analysisCache'
import { readMp4Header, remoteBytes, type Mp4Header } from './mp4Header'
import {
  NO_VIDEO,
  locateYtdlp,
  runYtdlpJson,
  cleanYtdlpError,
  ytdlpRuntimeArgs,
  ytdlpChildEnv
} from './ytdlp'
import type {
  MediaInfo,
  VideoFormat,
  AudioFormat,
  AudioLanguageGroup,
  SubtitleLang,
  PlaylistInfo
} from '@shared/types'

const execFileP = promisify(execFile)

export interface RawFormat {
  format_id: string
  ext?: string
  height?: number | null
  width?: number | null
  fps?: number | null
  vcodec?: string
  acodec?: string
  tbr?: number | null
  vbr?: number | null
  abr?: number | null
  asr?: number | null
  audio_channels?: number | null
  language?: string | null
  format_note?: string
  dynamic_range?: string | null
  filesize?: number | null
  filesize_approx?: number | null
  resolution?: string | null
  url?: string
  protocol?: string
  container?: string | null
  http_headers?: Record<string, string>
}

export interface RawInfo {
  id: string
  title?: string
  fulltitle?: string
  channel?: string | null
  uploader?: string | null
  duration?: number | null
  duration_string?: string | null
  thumbnail?: string | null
  extractor_key?: string
  extractor?: string
  is_live?: boolean
  language?: string | null
  webpage_url?: string
  original_url?: string
  formats?: RawFormat[]
  subtitles?: Record<string, unknown>
  automatic_captions?: Record<string, unknown>
  // A post, page or playlist: its videos, null where one could not be read
  // (the photos of a post).
  entries?: (RawInfo | null)[]
  playlist_index?: number | null
  playlist_count?: number | null
}

function codecFamily(codec: string | undefined): string {
  if (!codec || codec === 'none') return ''
  return codec.split('.')[0].toLowerCase()
}

function friendlyVcodec(codec: string): string {
  const fam = codecFamily(codec)
  if (fam.startsWith('avc') || fam === 'h264') return 'H.264'
  if (/^(hev|hvc)/.test(fam) || fam === 'h265') return 'H.265'
  if (fam.startsWith('av01') || fam === 'av1') return 'AV1'
  if (fam.startsWith('vp9') || fam === 'vp09') return 'VP9'
  if (fam.startsWith('vp8')) return 'VP8'
  return codec === 'none' ? '' : codec
}

function friendlyAcodec(codec: string): string {
  const fam = codecFamily(codec)
  if (fam.startsWith('mp4a') || fam === 'aac') return 'AAC'
  if (fam === 'opus') return 'Opus'
  if (fam === 'vorbis') return 'Vorbis'
  if (fam.startsWith('mp3')) return 'MP3'
  if (fam.startsWith('ec-3') || fam.startsWith('ac-3')) return 'AC-3'
  return codec === 'none' ? '' : codec
}

function pickSize(f: RawFormat): { size: number | null; approx: boolean } {
  if (typeof f.filesize === 'number') return { size: f.filesize, approx: false }
  if (typeof f.filesize_approx === 'number') return { size: f.filesize_approx, approx: true }
  return { size: null, approx: false }
}

function qualityLabel(f: RawFormat): string {
  const resolution = shortSide(f)
  if (resolution) {
    const fps = f.fps && f.fps >= 50 ? Math.round(f.fps).toString() : ''
    return `${resolution}p${fps}`
  }
  if (f.format_note) return f.format_note
  if (f.resolution) return f.resolution
  return f.format_id
}

export function parseVideoFormats(formats: RawFormat[], extractorKey?: string): VideoFormat[] {
  // Some extractors (X/Twitter's direct MP4 variants, for one) report no
  // codecs at all: vcodec/acodec are null rather than 'none'. A format with
  // dimensions is a video regardless of whether the codec is known.
  const videos = formats.filter((f) => {
    if (f.vcodec) return f.vcodec !== 'none'
    if (f.height || f.width) return true
    // A bare HTML <video src="...mp4"> can have no codec or dimensions
    // until playback. Keep that single direct file without guessing tracks.
    return extractorKey === 'HTML5MediaEmbed' && formats.length === 1 &&
      (f.protocol === 'http' || f.protocol === 'https') &&
      (f.ext === 'mp4' || f.ext === 'webm') && (!f.acodec || f.acodec === 'none') &&
      !f.abr && !f.asr && !f.tbr && !f.audio_channels && !!f.format_id
  })
  const mapped: VideoFormat[] = videos.map((f) => {
    const { size, approx } = pickSize(f)
    const acodecKnown = !!f.acodec && f.acodec !== 'none'
    const vcodecKnown = !!f.vcodec && f.vcodec !== 'none'
    return {
      formatId: f.format_id,
      ext: f.ext || '',
      height: f.height ?? null,
      width: f.width ?? null,
      fps: f.fps ?? null,
      vcodec: vcodecKnown ? friendlyVcodec(f.vcodec || '') : '',
      acodec: acodecKnown ? friendlyAcodec(f.acodec || '') : 'none',
      tbr: f.tbr ?? null,
      vbr: f.vbr ?? null,
      filesize: size,
      filesizeIsApprox: approx,
      formatNote: f.format_note || '',
      dynamicRange: f.dynamic_range ?? null,
      // acodec 'none' is an explicit "video only". A fully unknown pair
      // (direct http MP4s) is in practice a muxed progressive file.
      isProgressive: acodecKnown || (!vcodecKnown && f.acodec !== 'none'),
      // HLS copies call themselves mp4 too, but are not stored as one.
      mp4File: f.ext === 'mp4' && !/m3u8/i.test(f.protocol || ''),
      qualityLabel: !vcodecKnown && !f.height && !f.width ? 'Original' : qualityLabel(f)
    }
  })

  // Collapse near-duplicate rows per (height, fps, ext, codec-family) so the
  // table stays readable: keep one whose size is known, then the highest
  // bitrate. YouTube's HLS copies carry no size and a higher bitrate, and
  // used to hide the regular stream (137 behind 270 at 1080p H.264).
  const best = new Map<string, VideoFormat>()
  const sized = (f: VideoFormat): number => (f.filesize != null ? 1 : 0)
  for (const v of mapped) {
    // v.vcodec is already the friendly, distinct label (H.264/H.265/AV1/VP9); dynamic
    // range must stay in the key so HDR and SDR variants remain separate options.
    const key = `${v.height ?? 0}|${v.fps ?? 0}|${v.ext}|${v.vcodec}|${v.dynamicRange ?? ''}|${v.isProgressive}`
    const prev = best.get(key)
    if (!prev || sized(v) > sized(prev) || (sized(v) === sized(prev) && (v.tbr ?? 0) > (prev.tbr ?? 0))) {
      best.set(key, v)
    }
  }

  return [...best.values()].sort((a, b) => {
    if ((b.height ?? 0) !== (a.height ?? 0)) return (b.height ?? 0) - (a.height ?? 0)
    if ((b.fps ?? 0) !== (a.fps ?? 0)) return (b.fps ?? 0) - (a.fps ?? 0)
    return (b.tbr ?? 0) - (a.tbr ?? 0)
  })
}

export function parseAudioGroups(
  formats: RawFormat[],
  primaryLanguage: string | null
): { groups: AudioLanguageGroup[]; multiLanguage: boolean } {
  // Audio-only: no video codec and not explicitly audio-less. HLS audio
  // renditions (X/Twitter) leave acodec blank, so require a bitrate signal
  // instead of a codec, and never mistake dimensioned or storyboard formats
  // for audio.
  const audios = formats.filter(
    (f) =>
      (!f.vcodec || f.vcodec === 'none') &&
      f.acodec !== 'none' &&
      !f.height &&
      !f.width &&
      f.ext !== 'mhtml' &&
      (!!f.acodec || (f.abr ?? 0) > 0 || (f.tbr ?? 0) > 0)
  )

  // Some supported sites expose only progressive video+audio streams. Keep
  // audio extraction available and let `bestaudio/best` choose the best muxed
  // source instead of forcing the user to download video.
  if (
    audios.length === 0 &&
    formats.some(
      (f) =>
        f.acodec &&
        f.acodec !== 'none' &&
        f.vcodec !== 'none' &&
        (f.vcodec || f.height || f.width)
    )
  ) {
    const language = primaryLanguage
    return {
      multiLanguage: false,
      groups: [
        {
          language,
          languageLabel: language ? languageLabel(language) : 'Original audio',
          isDefault: true,
          formats: [
            {
              // Empty intentionally: buildAudioArgs falls back to bestaudio/best.
              formatId: '',
              ext: '',
              acodec: '',
              abr: null,
              asr: null,
              audioChannels: null,
              language,
              languageLabel: languageLabel(language),
              formatNote: 'from video',
              filesize: null,
              filesizeIsApprox: false,
              qualityLabel: 'Audio from best available video'
            }
          ]
        }
      ]
    }
  }

  const mapped: AudioFormat[] = audios.map((f) => {
    const { size, approx } = pickSize(f)
    const abr = f.abr ?? f.tbr ?? null
    const bitrate = abr ? `${Math.round(abr)} kbps` : f.format_note || ''
    const channels = f.audio_channels === 1 ? 'mono' : f.audio_channels ? 'stereo' : ''
    return {
      formatId: f.format_id,
      ext: f.ext || '',
      acodec: friendlyAcodec(f.acodec || ''),
      abr,
      asr: f.asr ?? null,
      audioChannels: f.audio_channels ?? null,
      language: f.language ?? null,
      languageLabel: languageLabel(f.language),
      formatNote: f.format_note || '',
      filesize: size,
      filesizeIsApprox: approx,
      qualityLabel: [bitrate, channels].filter(Boolean).join(' · ')
    }
  })

  const byLang = new Map<string, AudioFormat[]>()
  for (const a of mapped) {
    const key = a.language ?? '__default__'
    if (!byLang.has(key)) byLang.set(key, [])
    byLang.get(key)!.push(a)
  }

  const distinctLangs = [...byLang.keys()].filter((k) => k !== '__default__')
  const multiLanguage = distinctLangs.length > 1

  const groups: AudioLanguageGroup[] = [...byLang.entries()].map(([key, list]) => {
    const language = key === '__default__' ? null : key
    // The first entry is what the Audio tab downloads.
    list.sort(
      (a, b) =>
        Number(isLevelledAudio(a.formatId)) - Number(isLevelledAudio(b.formatId)) || (b.abr ?? 0) - (a.abr ?? 0)
    )
    return {
      language,
      languageLabel: language ? languageLabel(language) : 'Original audio',
      isDefault: false,
      formats: list
    }
  })

  // Mark the default group (matches the video's primary language, else the first).
  let defaultIdx = groups.findIndex((g) => g.language && g.language === primaryLanguage)
  if (defaultIdx < 0) defaultIdx = 0
  if (groups[defaultIdx]) groups[defaultIdx].isDefault = true

  // Sort so the default language is first, then alphabetical.
  groups.sort((a, b) => {
    if (a.isDefault) return -1
    if (b.isDefault) return 1
    return a.languageLabel.localeCompare(b.languageLabel)
  })

  return { groups, multiLanguage }
}

// A small, directly playable stream for the in-app trim editor: a muxed MP4
// up to 480p when the site has one, else the smallest video-only MP4.
// Manifest-based formats (HLS/DASH) cannot be played by a plain <video>.
export function pickPreview(formats: RawFormat[]): { url: string | null; hasAudio: boolean } {
  const direct = formats.filter(
    (f) =>
      typeof f.url === 'string' &&
      /^https?:/i.test(f.url) &&
      !/m3u8|dash|mhtml|ism/i.test(f.protocol || '') &&
      f.ext !== 'mhtml' &&
      !!f.vcodec &&
      f.vcodec !== 'none'
  )
  const bestSmall = (list: RawFormat[]): RawFormat | undefined => {
    const small = list.filter((f) => (f.height ?? 0) <= 480).sort((a, b) => (b.height ?? 0) - (a.height ?? 0))
    if (small.length > 0) return small[0]
    return [...list].sort((a, b) => (a.height ?? 0) - (b.height ?? 0))[0]
  }
  const muxed = direct.filter((f) => !!f.acodec && f.acodec !== 'none')
  const progressive = bestSmall(muxed.filter((f) => f.ext === 'mp4')) ?? bestSmall(muxed)
  if (progressive?.url) return { url: progressive.url, hasAudio: true }
  const silent = bestSmall(direct.filter((f) => f.ext === 'mp4'))
  return silent?.url ? { url: silent.url, hasAudio: false } : { url: null, hasAudio: false }
}

function parseSubtitles(info: RawInfo): SubtitleLang[] {
  const manual = Object.keys(info.subtitles || {})
  const auto = Object.keys(info.automatic_captions || {})
  const result: SubtitleLang[] = []
  const seen = new Set<string>()

  for (const code of manual) {
    if (seen.has(code)) continue
    seen.add(code)
    result.push({ code, label: languageLabel(code), isAuto: false })
  }

  // Add auto captions only for the video's own language to avoid a giant list
  // of machine-translated variants.
  const primary = info.language
  if (primary && auto.includes(primary) && !seen.has(primary)) {
    seen.add(primary)
    result.push({ code: primary, label: `${languageLabel(primary)} (auto)`, isAuto: true })
  }

  result.sort((a, b) => a.label.localeCompare(b.label))
  return result
}

const PLAYLIST_RE = /[?&]list=([^&]+)/i

async function getPlaylistInfo(
  url: string,
  ytdlpOverride?: string | null,
  extraArgs: readonly string[] = []
): Promise<PlaylistInfo | null> {
  const m = url.match(PLAYLIST_RE)
  if (!m) return null
  const listId = m[1]
  // Skip auto-generated mixes/radios and the personal "watch later"/"liked" lists.
  if (/^(RD|UL|LL|WL)/i.test(listId)) return null

  const bin = locateYtdlp(ytdlpOverride)
  if (!bin) return null
  try {
    const { stdout } = await execFileP(
      bin,
      [
        ...ytdlpRuntimeArgs(),
        ...extraArgs,
        '--flat-playlist',
        '-J',
        '--no-warnings',
        '--ignore-config',
        url
      ],
      {
        windowsHide: true,
        timeout: 25000,
        maxBuffer: 1024 * 1024 * 64,
        env: ytdlpChildEnv()
      }
    )
    const data = JSON.parse(stdout) as {
      _type?: string
      title?: string
      playlist_count?: number
      entries?: unknown[]
    }
    if (data._type !== 'playlist') return null
    const count = data.playlist_count ?? (Array.isArray(data.entries) ? data.entries.length : 0)
    if (!count || count < 2) return null
    return { title: data.title ?? null, count, url, direct: /\/playlist\?/i.test(url) }
  } catch {
    return null
  }
}

export async function analyze(
  url: string,
  ytdlpOverride?: string | null,
  extraArgs: readonly string[] = []
): Promise<MediaInfo> {
  const trimmed = url.trim()
  if (!trimmed) throw new Error('Please paste a link first.')

  // The playlist probe is a second yt-dlp run; start it alongside the main
  // analysis instead of after it so playlist links do not take twice as long.
  const [raw, playlist] = await Promise.all([
    analyzeRaw(trimmed, ytdlpOverride, extraArgs),
    getPlaylistInfo(trimmed, ytdlpOverride, extraArgs)
  ])
  const videos = await Promise.all(
    videosOf(raw).map(async (video) => {
      const info = toMediaInfo(await describeFiles(video), trimmed, playlist)
      // Snag downloads a video of a post by its place in the post. YouTube's
      // have an address of their own, which also downloads faster.
      if (!raw.entries?.includes(video) || video.extractor_key === 'Youtube') return info
      return { ...info, url: raw.webpage_url || trimmed, item: video.playlist_index ?? undefined }
    })
  )
  if (videos.length === 0) throw new Error(NO_VIDEO)
  if (videos.length === 1) return videos[0]

  // Instagram gives every video of a post the same title.
  if (new Set(videos.map((v) => v.title)).size < videos.length) {
    videos.forEach((v, i) => (v.title += ` (${v.item ?? i + 1})`))
  }
  // Its address names the slide on screen: /p/CODE/?img_index=2
  const slide = Number(/[?&]img_index=(\d+)/.exec(trimmed)?.[1])
  const more = (raw.playlist_count ?? 0) > (raw.entries?.length ?? 0) || undefined
  return { ...(videos.find((v) => v.item === slide) ?? videos[0]), items: videos, moreItems: more }
}

function videosOf(raw: RawInfo): RawInfo[] {
  if (!raw.entries) return [raw]
  return raw.entries
    .flatMap((entry) => (entry ? videosOf(entry) : []))
    .filter((video) => formats0(video).length > 0)
}

function toMediaInfo(raw: RawInfo, link: string, playlist: PlaylistInfo | null): MediaInfo {
  const formats = formats0(raw)
  const preview = pickPreview(formats)
  const videoFormats = parseVideoFormats(formats, raw.extractor_key)
  const { groups, multiLanguage } = parseAudioGroups(formats, raw.language ?? null)
  const subtitleLanguages = parseSubtitles(raw)

  return {
    url: raw.webpage_url || raw.original_url || link,
    id: raw.id,
    title: raw.title || raw.fulltitle || 'Untitled',
    channel: raw.channel ?? null,
    uploader: raw.uploader ?? null,
    durationSeconds: raw.duration ?? null,
    durationString: formatDuration(raw.duration) || raw.duration_string || null,
    thumbnail: raw.thumbnail ?? null,
    extractor: raw.extractor_key || raw.extractor || 'unknown',
    isLive: !!raw.is_live,
    videoFormats,
    audioGroups: groups,
    hasMultipleAudioLanguages: multiLanguage,
    subtitleLanguages,
    playlist,
    previewUrl: preview.url,
    previewHasAudio: preview.hasAudio
  }
}

// How many videos of a post, page or playlist to read. Instagram sends all of
// them (20 at most) in one answer; elsewhere each can take seconds of its own.
// A YouTube playlist or channel is read by its first video alone.
function readLimit(url: string): number {
  if (isYouTubeUrl(url)) return 1
  return isInstagramUrl(url) ? 20 : 10
}

// YouTube links: the fast client set first, the wider one only when the fast
// run fails or comes back without formats (videos the default clients refuse).
// Other sites ignore the client argument, so they get a single run.
async function analyzeRaw(
  url: string,
  ytdlpOverride: string | null | undefined,
  extraArgs: readonly string[]
): Promise<RawInfo> {
  const items = `1:${readLimit(url)}`
  const base = ['-J', '--no-playlist', '--playlist-items', items, '--no-warnings', '--ignore-config', ...extraArgs]
  if (isYouTubeUrl(url)) {
    try {
      const fast = (await runYtdlpJson([...base, ...YOUTUBE_FAST_CLIENT_ARGS, url], ytdlpOverride)) as RawInfo
      if (videosOf(fast).some((video) => formats0(video).length > 0)) return fast
    } catch {
      /* fall through to the full client set */
    }
  }
  return runYtdlpJson([...base, ...YOUTUBE_CLIENT_ARGS, url], ytdlpOverride) as Promise<RawInfo>
}

function formats0(raw: RawInfo): RawFormat[] {
  return raw.formats || []
}

// Complete files that yt-dlp lists without their contents: Facebook's sd and
// hd, a bare .mp4 link, and Instagram's when signed out. Signed in, Instagram
// labels them with the codec of its separate streams instead. They are the
// only H.264 a recent reel has.
function needsHeader(f: RawFormat, extractorKey = ''): boolean {
  if (!f.url?.startsWith('https:') || f.protocol !== 'https') return false
  if (!/^(mp4|m4v|mov)$/.test(f.ext || '')) return false
  if (extractorKey.startsWith('Instagram')) return f.container !== 'mp4_dash'
  return !f.vcodec && !f.height && !f.width
}

const MAX_HEADERS = 4
const HEADER_TIMEOUT_MS = 4000

// Fills in what those files hold, from their own headers. One that cannot be
// read stays as yt-dlp listed it.
export async function describeFiles(raw: RawInfo): Promise<RawInfo> {
  const formats = formats0(raw)
  const unclear = formats.filter((f) => needsHeader(f, raw.extractor_key))
  if (unclear.length === 0) return raw

  // Instagram lists one file three times.
  const byUrl = new Map(unclear.map((f) => [f.url as string, f]))
  const signal = AbortSignal.timeout(HEADER_TIMEOUT_MS)
  const headers = new Map<string, Mp4Header>()
  await Promise.all(
    [...byUrl].slice(0, MAX_HEADERS).map(async ([url, f]) => {
      try {
        headers.set(url, await readMp4Header(remoteBytes(url, f.http_headers ?? {}, signal)))
      } catch (err) {
        console.warn('[snag] Could not read a video file header:', (err as Error).message)
      }
    })
  )

  const duration = raw.duration ?? [...headers.values()].find((h) => h.duration)?.duration ?? null
  return {
    ...raw,
    duration,
    formats: formats.map((f) => {
      const header = unclear.includes(f) ? headers.get(f.url as string) : undefined
      if (!header) return f
      const { vcodec, acodec, width, height } = header
      return { ...f, vcodec, acodec, width, height }
    })
  }
}

// Shared by the app windows and the extension's loopback API, so a hover
// prefetch from Chrome also makes the quick dialog and the full app instant.
const analyses = new AnalysisCache<MediaInfo>({ cacheable: (info) => !info.isLive })

export function analyzeCached(
  url: string,
  ytdlpOverride?: string | null,
  extraArgs: readonly string[] = []
): Promise<MediaInfo> {
  const key = `${ytdlpOverride ?? ''}\n${extraArgs.join(' ')}\n${url.trim()}`
  return analyses.get(key, () => analyze(url, ytdlpOverride, extraArgs))
}

// After a yt-dlp update or a different executable, old results may not
// reflect what the new binary can extract.
export function clearAnalysisCache(): void {
  analyses.clear()
}

export { cleanYtdlpError }
