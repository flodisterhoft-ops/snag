import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect } from 'vitest'
import { bestRowFor, matchingRow } from '../src/renderer/src/components/FormatPicker'
import type { AudioLanguageGroup, MediaInfo, VideoContainer, VideoFormat } from '../src/shared/types'

// Run the same fixtures through the shipped, dependency-free Chrome script.
const script = readFileSync('extension/content.js', 'utf8')
const helpers = script.slice(script.indexOf('const VIDEO_COMPAT'), script.indexOf('const PANEL_CSS'))
type ChromeRow = { container: VideoContainer; video: VideoFormat; tracks: Array<{ formatId: string }> }
const chrome = runInNewContext(helpers + '\n;({ rowsForQuality, matchingRow, qualityLabel, shortSide })') as {
  rowsForQuality(info: MediaInfo, groups: AudioLanguageGroup[], height: number): ChromeRow[]
  matchingRow(...args: Parameters<typeof matchingRow>): ChromeRow | null
  qualityLabel(lines: number): string
  shortSide(video: Partial<VideoFormat>): number
}

/** A function of the Chrome script that needs nothing from the page. */
export function chromeFunction<T>(name: string): T {
  const start = script.indexOf(`  function ${name}(`)
  return runInNewContext(`(${script.slice(start, script.indexOf('\n  }', start) + 4)})`) as T
}

/** What Chrome calls a video of this size. */
export const chromeLabel = (video: Partial<VideoFormat>): string => chrome.qualityLabel(chrome.shortSide(video))

/** The desktop picker's choice, after checking that Chrome makes the same one. */
export function checkBoth(info: MediaInfo, height: number, container: VideoContainer, groups = info.audioGroups) {
  const desktop = bestRowFor(container, info, groups, height)
  expectSame(chrome.rowsForQuality(info, groups, height).find((r) => r.container === container), desktop)
  return desktop
}

/** What a choice made for one video of a post comes to for another, the same in both. */
export function matchBoth(info: MediaInfo, lines: number, container: VideoContainer, groups = info.audioGroups) {
  const desktop = matchingRow(info, groups, lines, container, 'mp4')
  const other = chrome.matchingRow(info, groups, lines, container, 'mp4')
  expectSame(other, desktop)
  expect(other?.container).toBe(desktop?.container)
  return desktop
}

function expectSame(row: ChromeRow | null | undefined, desktop: ReturnType<typeof bestRowFor>): void {
  expect(row?.video.formatId).toBe(desktop?.video.formatId)
  expect(row?.tracks.map((f) => f.formatId)).toEqual(desktop?.audioTracks.map((f) => f.formatId))
}
