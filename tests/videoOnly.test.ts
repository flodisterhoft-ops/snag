import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { parseAudioGroups, parseVideoFormats, type RawFormat } from '../src/main/metadata'
import { buildVideoSelector } from '../src/main/args'
import { bestRowFor } from '../src/renderer/src/components/FormatPicker'
import { isVideoOnlySource } from '../src/shared/container'
import type { AudioLanguageGroup, MediaInfo, VideoContainer, VideoFormat } from '../src/shared/types'

// Run the same fixtures through the shipped, dependency-free Chrome script.
const script = readFileSync('extension/content.js', 'utf8')
const helpers = script.slice(script.indexOf('const VIDEO_COMPAT'), script.indexOf('const PANEL_CSS'))
const chromeRows = runInNewContext(helpers + '\nrowsForQuality') as (
  info: MediaInfo, groups: AudioLanguageGroup[], height: number
) => Array<{ container: VideoContainer; video: VideoFormat; tracks: Array<{ formatId: string }> }>

const direct = { format_id: '0', protocol: 'http', ext: 'mp4' }
const silent = { ...direct, format_id: '360p', width: 640, height: 360, acodec: 'none' }
const muxed = { ...silent, format_id: 'with-audio', acodec: 'mp4a.40.2' }
const opus = { format_id: 'sound', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 128 }

function analyze(formats: RawFormat[]) {
  const { groups, multiLanguage } = parseAudioGroups(formats, null)
  return {
    audioGroups: groups,
    hasMultipleAudioLanguages: multiLanguage,
    videoFormats: parseVideoFormats(formats, 'HTML5MediaEmbed')
  } as MediaInfo
}

function checkBoth(info: MediaInfo, height: number, container: VideoContainer, groups = info.audioGroups) {
  const desktop = bestRowFor(container, info, groups, height)
  const chrome = chromeRows(info, groups, height).find((r) => r.container === container)
  expect(chrome?.video.formatId).toBe(desktop?.video.formatId)
  expect(chrome?.tracks.map((f) => f.formatId)).toEqual(desktop?.audioTracks.map((f) => f.formatId))
  return desktop
}

describe('video-only downloads', () => {
  it('keeps a real video without any audio and passes its exact ID to yt-dlp', () => {
    const info = analyze([silent])
    expect(isVideoOnlySource(info)).toBe(true)
    const row = checkBoth(info, 360, 'mp4')!
    expect(row.audioTracks).toEqual([])
    expect(row.video.formatId).toBe('360p')
    expect(buildVideoSelector({ videoFormatId: row.video.formatId }, 'mp4').split('/')).toContain('360p')
    expect(checkBoth(info, 360, 'mkv')).not.toBeNull()
    expect(checkBoth(info, 360, 'webm')).toBeNull()
  })

  it('keeps the sole bare HTML video without inventing a resolution or audio track', () => {
    const info = analyze([direct])
    expect(info.audioGroups).toHaveLength(0)
    expect(checkBoth(info, 0, 'mp4')?.video).toMatchObject({ formatId: '0', qualityLabel: 'Original' })
    expect(parseVideoFormats([direct], 'Other')).toEqual([])
    expect(analyze([direct, silent]).videoFormats.map((f) => f.formatId)).toEqual(['360p'])
  })

  it('excludes audio-only files, storyboards and non-direct streams from the fallback', () => {
    for (const fields of [{ vcodec: 'none' }, { acodec: 'aac' }, { abr: 128 }, { tbr: 128 },
      { audio_channels: 2 }, { ext: 'mhtml' }, { ext: 'm4a' }, { protocol: 'm3u8_native' }]) {
      expect(analyze([{ ...direct, ...fields }]).videoFormats).toEqual([])
    }
  })

  it('keeps the muxed option when a smaller silent stream has no separate audio', () => {
    const info = analyze([{ ...silent, filesize: 1 }, { ...muxed, filesize: 20 }])
    expect(isVideoOnlySource(info)).toBe(false)
    expect(info.audioGroups[0].formats[0].formatId).toBe('')
    expect(checkBoth(info, 360, 'mp4')?.video.formatId).toBe('with-audio')
  })

  it('never discards an available track to force a container or bypass an empty selection', () => {
    const info = analyze([silent, opus])
    expect(checkBoth(info, 360, 'mp4')).toBeNull()
    expect(checkBoth(info, 360, 'mkv', [])).toBeNull()
    expect(checkBoth(info, 360, 'mkv')?.audioTracks[0].formatId).toBe('sound')
  })
})
