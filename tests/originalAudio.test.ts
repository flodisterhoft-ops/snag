import { describe, expect, it } from 'vitest'
import { parseAudioGroups, parseVideoFormats, type RawFormat } from '../src/main/metadata'
import { isLevelledAudio } from '../src/shared/container'
import type { MediaInfo } from '../src/shared/types'
import { checkBoth } from './pickers'

// YouTube adds volume-levelled copies of its tracks, marked "-drc".
const aac = (format_id: string, abr: number): RawFormat =>
  ({ format_id, abr, ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2' })
const opus = (format_id: string, abr: number): RawFormat =>
  ({ format_id, abr, ext: 'webm', vcodec: 'none', acodec: 'opus' })
const video: RawFormat[] = [
  { format_id: '137', ext: 'mp4', width: 1920, height: 1080, vcodec: 'avc1.640028', acodec: 'none' },
  { format_id: '248', ext: 'webm', width: 1920, height: 1080, vcodec: 'vp9', acodec: 'none' }
]

function analyze(audio: RawFormat[]) {
  const { groups, multiLanguage } = parseAudioGroups(audio, null)
  return {
    videoFormats: parseVideoFormats(video),
    audioGroups: groups,
    hasMultipleAudioLanguages: multiLanguage
  } as MediaInfo
}
const sound = (info: MediaInfo, container: 'mp4' | 'mkv' | 'webm') =>
  checkBoth(info, 1080, container)?.audioTracks[0].formatId

describe('original sound before a volume-levelled copy', () => {
  it('wins at the same and at a slightly lower bitrate', () => {
    const info = analyze([opus('251-drc', 121.5), aac('140-drc', 129.878), opus('251', 118.5), aac('140', 129.878)])
    expect(sound(info, 'mp4')).toBe('140')
    expect(sound(info, 'webm')).toBe('251')
    expect(sound(info, 'mkv')).toBe('140')
    // The Audio tab downloads the first entry.
    expect(info.audioGroups[0].formats.map((f) => f.formatId)).toEqual(['140', '251', '140-drc', '251-drc'])
  })

  it('still uses the levelled copy when nothing else fits the file type', () => {
    const info = analyze([aac('140-drc', 129), opus('251', 118)])
    expect(sound(info, 'mp4')).toBe('140-drc')
    expect(sound(info, 'mkv')).toBe('251')
  })

  it('recognises the copy of a dubbed track and nothing else', () => {
    expect(['140-drc', '251-drc-1'].map(isLevelledAudio)).toEqual([true, true])
    expect(['140', '140-1', 'hls-drcaudio', ''].map(isLevelledAudio)).toEqual([false, false, false, false])
  })
})
