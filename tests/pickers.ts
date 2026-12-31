import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect } from 'vitest'
import { bestRowFor } from '../src/renderer/src/components/FormatPicker'
import type { AudioLanguageGroup, MediaInfo, VideoContainer, VideoFormat } from '../src/shared/types'

// Run the same fixtures through the shipped, dependency-free Chrome script.
const script = readFileSync('extension/content.js', 'utf8')
const helpers = script.slice(script.indexOf('const VIDEO_COMPAT'), script.indexOf('const PANEL_CSS'))
const chromeRows = runInNewContext(helpers + '\nrowsForQuality') as (
  info: MediaInfo, groups: AudioLanguageGroup[], height: number
) => Array<{ container: VideoContainer; video: VideoFormat; tracks: Array<{ formatId: string }> }>

/** The desktop picker's choice, after checking that Chrome makes the same one. */
export function checkBoth(info: MediaInfo, height: number, container: VideoContainer, groups = info.audioGroups) {
  const desktop = bestRowFor(container, info, groups, height)
  const chrome = chromeRows(info, groups, height).find((r) => r.container === container)
  expect(chrome?.video.formatId).toBe(desktop?.video.formatId)
  expect(chrome?.tracks.map((f) => f.formatId)).toEqual(desktop?.audioTracks.map((f) => f.formatId))
  return desktop
}
