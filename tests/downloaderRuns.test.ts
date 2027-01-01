import { EventEmitter } from 'events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DownloadRequest } from '../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => 'C:\\SnagTest' } }))
vi.mock('../src/main/notify', () => ({ notifyComplete: vi.fn(), notifyError: vi.fn() }))
vi.mock('../src/main/ytdlp', async (original) => ({
  ...(await original<typeof import('../src/main/ytdlp')>()),
  locateYtdlp: () => 'yt-dlp',
  ffmpegDir: () => null
}))
// A yt-dlp that prints what the test tells it to.
const pipe = () => Object.assign(new EventEmitter(), { setEncoding: () => {} })
const running = vi.hoisted(() => ({ child: null as unknown }))
vi.mock('child_process', async (original) => ({
  ...(await original<typeof import('child_process')>()),
  spawn: () => (running.child = Object.assign(new EventEmitter(), { stdout: pipe(), stderr: pipe() }))
}))

import { DownloadManager } from '../src/main/downloader'

let dir = ''
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'snag-runs-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function start(fields: Partial<DownloadRequest>) {
  const manager = new DownloadManager()
  const { id } = manager.enqueue({
    url: 'https://example.com/post', title: 'Post', thumbnail: null, kind: 'video', saveDir: dir, selectionLabel: '', ...fields
  })
  const child = running.child as EventEmitter & Record<'stdout' | 'stderr', EventEmitter>
  return {
    manager,
    job: () => manager.getJob(id)!,
    file: (name: string) => {
      writeFileSync(join(dir, name), 'video')
      return join(dir, name)
    },
    print: (...lines: string[]) => child.stdout.emit('data', lines.map((l) => `${l}\r\n`).join('')),
    fail: (line: string) => child.stderr.emit('data', `ERROR: ${line}\r\n`),
    exit: (code: number) => child.emit('close', code)
  }
}

describe('a run that saves several videos', () => {
  it('keeps the finished ones when it is canceled', () => {
    const run = start({ downloadWholePlaylist: true })
    const first = run.file('one.mp4')
    const second = run.file('two.f137.mp4.part')
    run.print('[download] Downloading item 1 of 3', `[download] Destination: ${first}`)
    run.print('[download] Downloading item 2 of 3', `[download] Destination: ${second.slice(0, -5)}`)
    run.manager.cancel(run.job().id)
    run.exit(1)
    expect(run.job().status).toBe('canceled')
    expect(existsSync(first)).toBe(true)
    expect(existsSync(second)).toBe(false)
  })

  it('counts a post as saved when only its photos had no video', () => {
    const run = start({})
    const video = run.file('clip.mp4')
    run.print('[download] Downloading item 1 of 2', `[download] Destination: ${video}`)
    run.print('[download] Downloading item 2 of 2')
    run.fail('[Instagram] abc: No video formats found!')
    run.exit(1)
    expect(run.job()).toMatchObject({ status: 'completed', filepath: video, sizeLabel: expect.any(String) })
  })

  it('says how many videos of a playlist are missing, and why', () => {
    const run = start({ downloadWholePlaylist: true })
    const secret = '[youtube] abc: Private video. Sign in if you have been granted access'
    run.print('[download] Downloading item 1 of 3')
    run.fail(secret)
    run.print('[download] Downloading item 2 of 3', `[download] Destination: ${run.file('two.mp4')}`)
    run.print('[download] Downloading item 3 of 3')
    run.fail(secret)
    run.exit(1)
    expect(run.job()).toMatchObject({
      status: 'error', errorMessage: '2 of the videos could not be saved: This video is private.'
    })
  })

  it("does not pass the last file's size off as the whole playlist's", () => {
    const run = start({ downloadWholePlaylist: true })
    run.print('[download] Downloading item 1 of 2', `[download] Destination: ${run.file('one.mp4')}`)
    const last = run.file('two.mp4')
    run.print('[download] Downloading item 2 of 2', `[download] Destination: ${last}`)
    run.exit(0)
    expect(run.job()).toMatchObject({ status: 'completed', filepath: last, sizeLabel: null })
  })

  it('numbers the videos of a playlist, not the one picked from a post', () => {
    const progress = 'SNAGPROG| 50.0%|1MiB/s|00:01|100B|2|3'
    const playlist = start({ downloadWholePlaylist: true })
    playlist.print(progress)
    expect(playlist.job().itemLabel).toBe('Item 2 of 3')
    const pick = start({ playlistItem: 2 })
    pick.print(progress)
    expect(pick.job()).toMatchObject({ progress: 50, itemLabel: null })
  })
})
