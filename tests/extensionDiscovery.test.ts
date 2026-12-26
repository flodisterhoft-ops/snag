import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'

const script = readFileSync('extension/content.js', 'utf8')

async function frame(disabledSites: string[], visibilityState = 'visible', withVideo = false, read = async () => ({ disabledSites })) {
  vi.useFakeTimers()
  let changeSites!: (change: object, area: string) => void
  let visibility!: () => void
  const roots = new Set<object>()
  class Observer {
    private targets = new Set<object>()
    observe(target: object) { this.targets.add(target); roots.add(target) }
    disconnect() {
      for (const target of this.targets) roots.delete(target)
      this.targets.clear()
    }
  }
  const frames: Array<() => void> = []
  const shadowRoot = { querySelector: () => withVideo ? {} : null, querySelectorAll: () => [] }
  const document = {
    visibilityState,
    documentElement: { addEventListener: vi.fn() },
    addEventListener(event: string, handler: () => void) {
      if (event === 'visibilitychange') visibility = handler
    },
    getElementsByTagName: () => [],
    querySelectorAll: vi.fn((selector: string) => selector === '*' ? [{ localName: 'custom-player', shadowRoot }] : [])
  }
  runInNewContext(script, {
    document, window: {}, location: { hostname: 'embed.test', ancestorOrigins: ['https://page.test'] },
    URL, MutationObserver: Observer, addEventListener: vi.fn(), performance, setInterval, clearInterval, clearTimeout,
    requestAnimationFrame: (fn: () => void) => frames.push(fn),
    chrome: { storage: {
      local: { get: read },
      onChanged: { addListener: (fn: typeof changeSites) => { changeSites = fn } }
    } }
  })
  await vi.advanceTimersByTimeAsync(0)
  return {
    roots, frames, scans: document.querySelectorAll,
    sites: (newValue: string[]) => changeSites({ disabledSites: { newValue } }, 'local'),
    show: (visible: boolean) => { document.visibilityState = visible ? 'visible' : 'hidden'; visibility() }
  }
}

afterEach(() => { vi.useRealTimers() })

it('honors a site switch made before the initial storage read returns', async () => {
  let resolve!: (value: { disabledSites: string[] }) => void
  const pending = new Promise<{ disabledSites: string[] }>((done) => { resolve = done })
  const f = await frame([], 'visible', false, () => pending)
  f.sites(['page.test'])
  resolve({ disabledSites: [] })
  await vi.advanceTimersByTimeAsync(60000)
  expect(f.scans).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('starts enabled after a failed initial storage read', async () => {
  const f = await frame([], 'visible', false, async () => { throw new Error('unavailable') })
  expect(f.scans).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
})

it('drops a pending video layout pass on disable and schedules one on re-enable', async () => {
  const f = await frame([], 'visible', true)
  expect(f.frames).toHaveLength(1)
  f.sites(['embed.test'])
  f.frames.shift()!()
  expect(f.scans).not.toHaveBeenCalledWith('video')
  f.sites([])
  expect(f.frames).toHaveLength(1)
  f.frames.shift()!()
  expect(f.scans).toHaveBeenCalledWith('video')
})

it('skips blocked frames and restores both page and shadow observers on re-enable', async () => {
  const f = await frame(['page.test'])
  vi.advanceTimersByTime(60000)
  expect(f.scans).toHaveBeenCalledTimes(0)
  expect(vi.getTimerCount()).toBe(0)
  f.sites([])
  expect(f.roots.size).toBe(2)
  f.sites(['embed.test'])
  expect(f.roots.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
  f.sites([])
  expect(f.roots.size).toBe(2)
  expect(f.scans).toHaveBeenCalledTimes(2)
})

it('starts discovery on visibility and resumes one heartbeat after a hidden period', async () => {
  const f = await frame([], 'hidden')
  expect(f.scans).toHaveBeenCalledTimes(0)
  expect(vi.getTimerCount()).toBe(0)
  f.show(true)
  f.sites(['unrelated.test'])
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(11000)
  expect(f.scans).toHaveBeenCalledTimes(2)
  f.show(false)
  expect(f.roots.size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(60000)
  f.show(true)
  expect(f.roots.size).toBe(2)
  expect(f.scans).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(1)
})
