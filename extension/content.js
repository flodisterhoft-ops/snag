// Snag for Chrome — content script.
// Pins one floating download button to the top-right corner of every
// large-enough <video> (and, on YouTube, to thumbnails under the pointer).
// Clicking it opens a quality-picker panel right on top of the page; the
// download itself then flies into a small progress toast in the corner.
// Starts Snag through snag://open when the app isn't running.

;(() => {
  const MIN_WIDTH = 250
  const MIN_HEIGHT = 140
  // The button is a tab attached to the video's edge (see content.css).
  const BTN_W = 44
  const BTN_H = 36
  // Keeps a tab that moved left of corner controls off the far edge.
  const EDGE_MARGIN = 10
  const PANEL_BASE_WIDTH = 300
  const HOST = location.hostname
  const IS_YT = /(^|\.)youtube\.com$/i.test(HOST)
  const IS_IG = /(^|\.)instagram\.com$/i.test(HOST)
  // The site in the address bar. The right-click switch is per site, and an
  // embedded player (a YouTube or Vimeo frame on a blog) follows the switch
  // of the page it sits in as well as its own.
  const TOP_HOST = (() => {
    try {
      const origins = location.ancestorOrigins
      return origins && origins.length ? new URL(origins[origins.length - 1]).hostname : HOST
    } catch {
      return HOST
    }
  })()
  function isDisabledHere(list) {
    return Array.isArray(list) && (list.includes(HOST) || list.includes(TOP_HOST))
  }

  // The corner toast is sized for a 1920px-wide viewport; wide 4K desktops
  // get it proportionally larger so it stays readable. The picker panel keeps
  // its size: it sits next to the video, where big is in the way.
  function uiScale() {
    return Math.min(1.6, Math.max(1, Math.max(innerWidth, screen.width || 0) / 1920))
  }

  // Wait for the per-site preference before starting any discovery.
  let disabled = true
  const buttons = new Map() // <video> element -> its button element
  const analysisByUrl = new Map()
  let prefetchTimer = null
  let prefetchUrl = null

  const LANG_NAMES = {
    en: 'English', de: 'German', es: 'Spanish', fr: 'French', it: 'Italian',
    pt: 'Portuguese', nl: 'Dutch', pl: 'Polish', ru: 'Russian', uk: 'Ukrainian',
    tr: 'Turkish', ar: 'Arabic', hi: 'Hindi', bn: 'Bengali', ja: 'Japanese',
    ko: 'Korean', zh: 'Chinese', th: 'Thai', vi: 'Vietnamese', id: 'Indonesian',
    fa: 'Persian', ur: 'Urdu', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam',
    mr: 'Marathi', pa: 'Punjabi', sv: 'Swedish', no: 'Norwegian', da: 'Danish',
    fi: 'Finnish', cs: 'Czech', el: 'Greek', ro: 'Romanian', hu: 'Hungarian'
  }

  function langBase(code) {
    return String(code || '').toLowerCase().split('-')[0]
  }
  function langLabel(code) {
    if (!code) return 'Original'
    return LANG_NAMES[langBase(code)] || code.toUpperCase()
  }

  function formatBytes(n) {
    if (!n || !isFinite(n) || n <= 0) return '—'
    const units = ['B', 'KB', 'MB', 'GB']
    let i = 0
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
    return (n >= 100 || i === 0 ? Math.round(n) : i >= 3 ? n.toFixed(2) : n.toFixed(1)) + ' ' + units[i]
  }

  function shortPath(p) {
    if (!p) return ''
    const parts = p.split(/[\\/]/)
    return parts.length > 2 ? '…\\' + parts.slice(-2).join('\\') : p
  }

  function deepLink(url) {
    return 'snag://download?url=' + encodeURIComponent(url || location.href)
  }

  // A YouTube watch or Shorts URL, or null for any other YouTube page.
  function youtubeVideoUrl(href) {
    try {
      const parsed = new URL(href, location.origin)
      const videoId = parsed.searchParams.get('v')
      if (videoId && /^[\w-]{6,}$/.test(videoId)) return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
      const short = parsed.pathname.match(/^\/shorts\/([\w-]{6,})/)
      if (short) return `https://www.youtube.com/shorts/${short[1]}`
    } catch {
      /* not a video link */
    }
    return null
  }

  // The post an Instagram link names, or null for a feed, profile or story.
  function instagramPost(href) {
    const post = String(href || '').match(/^(?:https?:\/\/(?:www\.)?instagram\.com)?(?:\/[\w.]+)?\/(p|tv|reels?(?!\/audio\/))\/([\w-]+)/)
    return post && `https://www.instagram.com/${post[1]}/${post[2]}/`
  }

  // The page URL is not always the video's URL. On X/Twitter the feed itself
  // is not extractable — resolve the enclosing tweet's permalink instead.
  // On YouTube this is null when the page does not say which video is
  // playing: a feed or channel URL would make Snag read the whole channel.
  function resolveTargetUrl(video) {
    if (IS_YT) {
      // Homepage hover previews are portaled into a global ytd-video-preview,
      // outside the thumbnail card. YouTube keeps the real watch link inside
      // that preview even though the <video> itself has no useful ancestor URL.
      const preview = video && video.closest && video.closest('ytd-video-preview')
      const previewLink = preview && preview.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]')
      const fromPreview = previewLink && youtubeVideoUrl(previewLink.href)
      if (fromPreview) return fromPreview
      const fromPage = youtubeVideoUrl(location.href)
      if (fromPage) return fromPage
      // The miniplayer and a channel's trailer play on feed and channel
      // pages; the player's own title link names the video.
      const player = video && video.closest && video.closest('.html5-video-player')
      const titleLink = player && player.querySelector('a.ytp-title-link')
      const fromTitle = titleLink && titleLink.getAttribute('href') && youtubeVideoUrl(titleLink.href)
      if (fromTitle) return fromTitle
      // YouTube's miniplayer leaves that link empty. The watch page it came
      // from stays in the document, hidden, with its video ID, which is the
      // video playing as long as the titles agree: from a queue or autoplay
      // the miniplayer moves on to videos that page never showed.
      const watch = document.querySelector('ytd-watch-flexy[video-id]')
      const watchTitle = document.querySelector('ytd-watch-metadata #title')
      const playing = titleLink && titleLink.textContent.trim()
      if (watch && watchTitle && playing && playing === watchTitle.textContent.trim()) {
        return youtubeVideoUrl('/watch?v=' + encodeURIComponent(watch.getAttribute('video-id')))
      }
      return null
    }
    if (/(^|\.)(x\.com|twitter\.com)$/i.test(HOST)) {
      const statusRe = /\/([A-Za-z0-9_]+)\/status\/(\d+)/
      // A post's date links to it. A post quoted in it has a link as well,
      // which can come first but holds no text.
      let article = video && video.closest && video.closest('article')
      for (; article; article = article.parentElement && article.parentElement.closest('article')) {
        const links = [...article.querySelectorAll('a[href*="/status/"]')].filter((a) => statusRe.test(a.getAttribute('href')))
        const own = links.find((a) => a.querySelector('time')) || links.find((a) => a.textContent.trim()) || links[0]
        const m = own && own.getAttribute('href').match(statusRe)
        if (m) return `https://${HOST}/${m[1]}/status/${m[2]}`
      }
      const m = location.pathname.match(statusRe)
      if (m) return `https://${HOST}/${m[1]}/status/${m[2]}`
    }
    // Instagram's feed wraps a video in its post's link, and the date in every
    // post links to it too. An ad has neither, so it gets no button.
    if (IS_IG) {
      const post = instagramPost(location.href)
      if (post || /^\/stories\//.test(location.pathname)) return post || location.href
      const card = video && video.closest('article')
      const dates = card ? [...card.querySelectorAll('a[href] time')] : []
      const links = [video, ...dates].map((node) => node && node.closest('a[href]'))
      return links.reduce((found, a) => found || (a && instagramPost(a.getAttribute('href'))), null)
    }
    // Reddit feeds: the post around the player names the post (new Reddit's
    // shreddit-post, old Reddit's .thing carry its permalink). A video in no
    // post, such as a promoted one in the feed, has nothing Snag can open;
    // the feed URL itself is not a video.
    if (/(^|\.)reddit\.com$/i.test(HOST)) {
      for (let n = video, i = 0; n && i < 40; n = composedParent(n), i++) {
        const permalink = (n.getAttribute && n.getAttribute('permalink')) || (n.dataset && n.dataset.permalink)
        if (permalink) {
          try {
            return new URL(permalink, location.origin).href
          } catch {
            break
          }
        }
      }
      return /\/comments\//.test(location.pathname) ? location.href : null
    }
    return location.href
  }

  // Title and thumbnail the page already knows, so the panel can show the
  // video header the instant it opens instead of after yt-dlp finishes.
  function pageMeta(video) {
    const url = resolveTargetUrl(video) || location.href
    let title = (document.title || '').replace(/\s*[-–|]\s*(YouTube|Vimeo|TikTok|X|Twitter|Dailymotion|Twitch)\s*$/i, '').trim()
    let thumbnail = null
    const yt = url.match(/[?&]v=([\w-]{6,})/) || url.match(/\/shorts\/([\w-]{6,})/)
    if (/(^|\.)youtube\.com$/i.test(HOST) && yt) thumbnail = `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`
    else {
      const og = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]')
      if (og && og.content && /^https?:/i.test(og.content)) thumbnail = og.content
    }
    // Off the watch page (the miniplayer, a channel's trailer) the page title
    // names the feed or channel; the player's own title names the video.
    if (IS_YT && video && video.closest && !youtubeVideoUrl(location.href)) {
      const player = video.closest('.html5-video-player')
      const playing = player && player.querySelector('.ytp-title-link')
      if (playing && playing.textContent.trim()) title = playing.textContent.trim()
    }
    // Reddit's player carries its post's title and poster image; the page
    // title on a feed would name the subreddit instead.
    const redditPlayer = video && /(^|\.)reddit\.com$/i.test(HOST) ? composedClosest(video, 'shreddit-player') : null
    if (redditPlayer) {
      title = redditPlayer.getAttribute('post-title') || title
      const poster = redditPlayer.getAttribute('poster')
      if (poster && /^https:/i.test(poster)) thumbnail = poster
    }
    if (window !== window.top && !thumbnail) title = ''
    return { title, thumbnail }
  }

  // A reply that never came back means a stale page only when this script's
  // extension context is gone (Snag reloaded the extension). Chrome can also
  // stop the background worker in the middle of a long request; the context
  // survives that, and asking again works.
  function sendMessage(msg) {
    return new Promise((resolve) => {
      const lost = () => resolve({ ok: false, error: chrome.runtime && chrome.runtime.id ? 'interrupted' : 'extension' })
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError || !res) lost()
          else resolve(res)
        })
      } catch {
        lost()
      }
    })
  }

  // Background reads stop for a while once Snag turned out to be closed:
  // every visible video would otherwise scan for it again and again.
  let prefetchPausedUntil = 0

  function requestAnalysis(url, retried) {
    let request = analysisByUrl.get(url)
    if (!request) {
      request = sendMessage({ type: 'snag:analyze', url }).then((result) => {
        const error = result && result.error
        if (!result || ['not-running', 'not-paired', 'extension', 'timeout', 'interrupted'].includes(error)) {
          analysisByUrl.delete(url)
          if (error === 'not-running' || error === 'not-paired') prefetchPausedUntil = Date.now() + 30000
          // The app usually finished (and cached) the work a stopped worker
          // was waiting for.
          if (error === 'interrupted' && !retried) return requestAnalysis(url, true)
        }
        return result
      })
      analysisByUrl.set(url, request)
      while (analysisByUrl.size > 8) analysisByUrl.delete(analysisByUrl.keys().next().value)
    }
    return request
  }

  // Instagram's feed and reels are read only on request (the pointer on the
  // button, or a click): a signed-in account asking about every video that
  // scrolls past looks like a robot.
  function prefetchAnalysis(video) {
    if (IS_IG && !/\/(p|reel|tv)\//.test(location.pathname)) return
    const url = resolveTargetUrl(video)
    if (!url || Date.now() < prefetchPausedUntil) return
    if (analysisByUrl.has(url)) return
    if (prefetchTimer && prefetchUrl === url) return
    clearTimeout(prefetchTimer)
    prefetchUrl = url
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null
      prefetchUrl = null
      void requestAnalysis(url)
    }, 700)
  }

  // ---------- Container compatibility (friendly codec names from Snag) ----------

  const VIDEO_COMPAT = {
    mp4: /^(H\.264|H\.265|AV1)/i,
    webm: /^(VP9|VP8|AV1)/i,
    mkv: /./
  }
  const AUDIO_COMPAT = {
    mp4: /^(AAC|AC-3)/i,
    webm: /^(Opus|Vorbis)/i,
    mkv: /./
  }

  // Unknown codecs (blank strings from X/Twitter) pass when the source file
  // is already in the container's family — mirrors Snag's own rules.
  function videoOk(container, f) {
    if (container === 'mkv') return true
    if (!f.vcodec) return f.ext === (container === 'mp4' ? 'mp4' : 'webm')
    // An MP4 takes VP9 only from a site that stores it as MP4 itself.
    if (container === 'mp4' && f.mp4File && /^VP9/i.test(f.vcodec)) return true
    return VIDEO_COMPAT[container].test(f.vcodec)
  }
  function audioOk(container, f) {
    if (container === 'mkv') return true
    if (!f.acodec) return container === 'mp4' ? f.ext === 'm4a' || f.ext === 'mp4' : f.ext === 'webm'
    return AUDIO_COMPAT[container].test(f.acodec)
  }

  function compatibleAudio(container, group) {
    // An empty ID is the app's extraction fallback for muxed files, not a
    // separate audio stream that can be joined to another video.
    const ok = (group.formats || []).filter((f) => f.formatId && audioOk(container, f))
    // The app's order: YouTube's volume-levelled copies ("251-drc") last, then
    // the container's own sound format, then bitrate.
    const native = { mp4: 'm4a', webm: 'webm' }[container]
    const rank = (f) => (/-drc(-|$)/i.test(f.formatId) ? 2 : 0) + (f.ext === native ? 0 : 1)
    ok.sort((a, b) => rank(a) - rank(b) || (b.abr || 0) - (a.abr || 0))
    return ok[0] || null
  }

  // The number in "1080p": a portrait video goes by its width, as a landscape
  // one does by its height.
  function shortSide(f) {
    return f.width && f.height ? Math.min(f.width, f.height) : f.height || f.width || 0
  }

  function qualityLabel(lines) {
    if (lines <= 0) return 'Best'
    if (lines >= 4320) return '8K'
    if (lines >= 2160) return '4K'
    if (lines >= 1440) return '2K'
    return `${lines}p`
  }

  function recommendedRow(rows, multipleAudio, preferred) {
    return (multipleAudio && rows.find((r) => r.container === 'mkv')) ||
      (!multipleAudio && rows.find((r) => r.container === 'mp4')) ||
      rows.find((r) => r.container === preferred) || rows[0] || null
  }

  // Match the desktop picker. An incompatible audio choice must never
  // turn a source with sound into a silent download.
  function isVideoOnlySource(info) {
    return info.videoFormats?.length > 0 && !info.hasMultipleAudioLanguages &&
      info.audioGroups?.length === 0 && info.videoFormats.every((f) => !f.isProgressive && f.acodec === 'none')
  }

  // Best stream for each container at the explicitly selected resolution.
  function rowsForQuality(info, selectedGroups, targetHeight) {
    const rows = []
    const videoOnly = isVideoOnlySource(info)
    for (const container of ['mp4', 'mkv', 'webm']) {
      const audio = selectedGroups.map((g) => compatibleAudio(container, g)).filter(Boolean)
      const candidates = (info.videoFormats || []).filter((f) => {
        if (!f.isProgressive && !videoOnly && !audio.length) return false
        if (info.hasMultipleAudioLanguages && f.isProgressive) return false
        if (!videoOk(container, f)) return false
        if (f.isProgressive && f.acodec && f.acodec !== 'none' && !AUDIO_COMPAT[container].test(f.acodec)) return false
        return true
      })
      if (!candidates.length) continue
      let pool = candidates.filter((f) => (f.height || 0) === targetHeight)
      if (!pool.length) continue
      const maxFps = Math.max(...pool.map((f) => f.fps || 0))
      pool = pool.filter((f) => (f.fps || 0) === maxFps)
      // MP4 is the plays-everywhere pick: H.264 whenever the site has it at this
      // quality (YouTube: up to 1080p). Other containers take the smallest file.
      const h264First = (a, b) =>
        container === 'mp4' ? Number(b.vcodec === 'H.264') - Number(a.vcodec === 'H.264') : 0
      pool.sort((a, b) => h264First(a, b) || (a.filesize ?? Infinity) - (b.filesize ?? Infinity) || (b.tbr || 0) - (a.tbr || 0))
      const video = pool[0]

      const tracks = video.isProgressive ? [] : audio

      let total = video.filesize
      let approx = video.filesizeIsApprox
      for (const t of tracks) {
        if (total != null && t.filesize != null) total += t.filesize
        else approx = true
      }
      rows.push({ container, video, tracks, total, approx })
    }
    return rows
  }

  // The heights this video can be saved at, highest first; 0 when unknown.
  function availableHeights(info, groups) {
    const measured = [...new Set((info.videoFormats || []).map((f) => f.height || 0).filter(Boolean))]
    const base = measured.length ? measured : (info.videoFormats || []).length ? [0] : []
    return base.sort((a, b) => b - a).filter((height) => rowsForQuality(info, groups, height).length > 0)
  }

  // The nearest a video comes to a choice made for another one: at most that
  // quality, in the same file type when it has it.
  function matchingRow(info, groups, lines, container, preferred) {
    const tiers = availableHeights(info, groups).map((height) => rowsForQuality(info, groups, height))
    const rows = tiers.find(([row]) => shortSide(row.video) <= lines) || tiers[tiers.length - 1] || []
    return rows.find((r) => r.container === container) || recommendedRow(rows, groups.length >= 2, preferred)
  }

  // Which video of a post the button was on: the one its poster names (X puts
  // the id there), else the one as long as it, else the slide in Instagram's
  // address (?img_index=2), else the first.
  function clickedVideo(items, video, slide) {
    const named = items.find((item) => String(item.id || '').length > 7 && (video.poster || '').includes(item.id))
    if (named) return named
    const off = (item) => Math.abs((item.durationSeconds || 0) - video.duration)
    const near = items.filter((item) => off(item) < 1).sort((a, b) => off(a) - off(b))
    const pool = near.length ? near : items
    return pool.find((item) => item.item === slide) || pool[0]
  }

  // ---------- Panel ----------

  const PANEL_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', system-ui, sans-serif; }
    .num { font-variant-numeric: tabular-nums; }
    .panel {
      width: ${PANEL_BASE_WIDTH}px; max-height: 78vh; overflow-y: auto; overscroll-behavior: contain;
      background: linear-gradient(180deg, #191c23, #14161c); color: #eef0f3;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 16px;
      box-shadow: 0 24px 60px -18px rgba(0,0,0,0.85);
      font-size: 13px; line-height: 1.45;
      transform-origin: top right; animation: snagIn 0.30s cubic-bezier(0.2, 0.9, 0.28, 1.12) both;
    }
    .panel:focus-visible { outline: 2px solid #c6f24d; outline-offset: 3px; }
    .panel.closing { animation: snagOut 0.16s ease both; }
    @keyframes snagIn { from { opacity: .35; transform: scale(0.09); border-radius: 50%; } to { opacity: 1; transform: none; border-radius: 16px; } }
    @keyframes snagOut { from { opacity: 1; transform: none; } to { opacity: .2; transform: scale(0.09); border-radius: 50%; } }
    .panel::-webkit-scrollbar { width: 9px; }
    .panel::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.14); border-radius: 8px; border: 2px solid transparent; background-clip: content-box; }
    .panel button { font-family: inherit; }

    /* header */
    .head { display: flex; align-items: center; gap: 10px; padding: 11px 12px 10px; border-bottom: 1px solid rgba(255,255,255,0.07); }
    .thumb { width: 58px; height: 36px; border-radius: 8px; flex-shrink: 0; position: relative; overflow: hidden; background: linear-gradient(135deg,#2c3446 0%,#1a2030 55%,#39303f 100%); }
    .thumb::after { content: ''; position: absolute; inset: 0; margin: auto; width: 0; height: 0; border-left: 9px solid rgba(255,255,255,0.85); border-top: 6px solid transparent; border-bottom: 6px solid transparent; }
    .thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .head-txt { flex: 1; min-width: 0; }
    .head-txt .t { font-weight: 600; font-size: 13px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .head-txt .m { color: #6f757f; font-size: 11px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .dot { width: 26px; height: 26px; border-radius: 7px; flex-shrink: 0; background: linear-gradient(150deg,#c6f24d,#a9e02f); display: grid; place-items: center; }
    .dot svg { width: 15px; height: 15px; stroke: #17200a; fill: none; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
    .x { width: 26px; height: 26px; border: 0; background: none; color: #a7adb7; cursor: pointer; border-radius: 7px; font-size: 14px; flex-shrink: 0; }
    .x:hover { background: rgba(255,255,255,0.08); color: #fff; }

    /* the videos of one post */
    .strip { position: relative; display: grid; grid-template-columns: repeat(auto-fill, minmax(46px, 1fr)); gap: 6px; padding: 10px 12px 2px; margin-bottom: -2px; max-height: 144px; overflow-y: auto; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.2) transparent; }
    .sv { position: relative; aspect-ratio: 1; padding: 0; border: 1px solid rgba(255,255,255,0.13); border-radius: 9px; background: #0f1116; color: #a7adb7; font-size: 11.5px; font-weight: 700; overflow: hidden; cursor: pointer; transition: border-color .13s, box-shadow .13s; }
    .sv:hover { border-color: rgba(255,255,255,0.3); }
    .sv:focus-visible { outline: 2px solid #c6f24d; outline-offset: 2px; }
    .sv.on { border-color: #c6f24d; box-shadow: 0 0 0 1px #c6f24d; }
    .sv.all.on { background: rgba(198,242,77,0.13); color: #eef0f3; }
    .sv img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .sv .d { position: absolute; right: 2px; bottom: 2px; padding: 0 3px; border-radius: 4px; background: rgba(0,0,0,0.8); color: #fff; font-size: 9px; line-height: 13px; }

    /* segmented Video / Audio */
    .seg { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; margin: 10px 12px 0; padding: 3px; background: #0f1116; border: 1px solid rgba(255,255,255,0.07); border-radius: 11px; position: relative; }
    .seg-ind { position: absolute; top: 3px; bottom: 3px; left: 3px; width: calc(50% - 4px); background: #252a34; border-radius: 8px; transition: left .22s cubic-bezier(.3,.8,.3,1); }
    .seg.audio .seg-ind { left: calc(50% + 1px); }
    .seg button { position: relative; z-index: 1; padding: 6px 0; border: 0; border-radius: 8px; background: none; color: #a7adb7; font-size: 12.5px; font-weight: 600; cursor: pointer; transition: color .18s; }
    .seg button.on { color: #fff; }

    /* quality list */
    .list { padding: 8px 6px 2px; display: flex; flex-direction: column; gap: 1px; }
    .qrow { display: flex; align-items: center; gap: 7px; width: 100%; padding: 7px 6px 7px 8px; border: 0; border-radius: 9px; background: none; color: #eef0f3; cursor: pointer; text-align: left; transition: background .13s; }
    .qrow:hover { background: rgba(255,255,255,0.045); }
    .qrow:focus-visible { outline: 2px solid #c6f24d; outline-offset: -2px; }
    .qrow .radio { width: 16px; height: 16px; border-radius: 50%; border: 1.6px solid rgba(255,255,255,0.28); flex-shrink: 0; display: grid; place-items: center; transition: border-color .15s; }
    .qrow.on .radio { border-color: #c6f24d; }
    .qrow .radio::after { content: ''; width: 8px; height: 8px; border-radius: 50%; background: #c6f24d; transform: scale(0); transition: transform .18s cubic-bezier(.3,.8,.3,1); }
    .qrow.on .radio::after { transform: scale(1); }
    .qrow .q { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
    .qrow .q strong { font-size: 13.5px; font-weight: 700; letter-spacing: 0.01em; }
    .qrow .q strong em { font-style: normal; font-size: 10px; font-weight: 700; color: #8d949f; vertical-align: 1px; margin-left: 1px; }
    .qrow .size { color: #a7adb7; font-size: 12px; min-width: 44px; text-align: right; flex-shrink: 0; white-space: nowrap; }
    .qrow.on .size { color: #eef0f3; font-weight: 600; }
    .qrow.on .q { flex: 0 0 auto; }
    .qrow.on .fchips { margin-left: auto; }
    .fchips { display: flex; gap: 2px; flex-shrink: 0; }
    .fchip { display: inline-flex; align-items: center; gap: 2px; padding: 3px 4px; border-radius: 7px; border: 1px solid rgba(255,255,255,0.13); background: none; cursor: pointer; color: #a7adb7; font-size: 10px; font-weight: 700; letter-spacing: 0.03em; transition: border-color .13s, color .13s, background .13s; }
    .fchip:hover { border-color: rgba(255,255,255,0.3); }
    .fchip.on { border-color: #c6f24d; background: rgba(198,242,77,0.13); color: #eef0f3; }
    .star { width: 8px; height: 8px; fill: #c6f24d; flex-shrink: 0; }

    /* audio tab */
    .audio-view { padding: 12px 12px 4px; display: flex; flex-direction: column; gap: 12px; }
    .audio-view .group .lbl2 { color: #6f757f; font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; margin-bottom: 7px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .chip { flex: 1; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 5px 6px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.13); background: #0f1116; background-clip: padding-box; color: #a7adb7; font-size: 11px; font-weight: 600; cursor: pointer; transition: border-color .13s, color .13s, background .13s; }
    .chip:hover { border-color: rgba(255,255,255,0.3); }
    .chip.on { background: rgba(198,242,77,0.13); border-color: #c6f24d; color: #eef0f3; }
    .lang-pref { padding: 10px; border: 1px solid rgba(198,242,77,0.22); border-radius: 10px; background: rgba(198,242,77,0.055); }
    .lang-pref p { margin: 0 0 8px; color: #a7adb7; font-size: 11.5px; line-height: 1.4; }
    .lang-pref .btn2 { width: 100%; padding: 8px 10px; }

    /* footer: download + share */
    .foot { padding: 10px 12px 12px; border-top: 1px solid rgba(255,255,255,0.07); margin-top: 7px; display: flex; flex-direction: column; }
    .foot-row { display: flex; gap: 8px; }
    .share { width: 42px; flex-shrink: 0; border: 0; border-radius: 12px; background: #252a34; color: #c6f24d; cursor: pointer; display: grid; place-items: center; transition: background .15s, transform .1s; }
    .share:hover { background: #2f3542; }
    .share:active { transform: translateY(1px); }
    .share:disabled { opacity: 0.5; cursor: not-allowed; }
    .share svg { width: 18px; height: 18px; stroke: currentColor; fill: none; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    /* share-app chooser: a small card that slides out beside the panel */
    .share-fly { position: absolute; left: calc(100% + 8px); bottom: 0; min-width: 200px; width: max-content; display: flex; flex-direction: column; gap: 2px; padding: 10px 8px 8px; background: linear-gradient(180deg, #191c23, #14161c); color: #eef0f3; border: 1px solid rgba(255,255,255,0.14); border-radius: 16px; box-shadow: 0 24px 60px -18px rgba(0,0,0,0.85); transform-origin: bottom left; animation: snagFlyIn .22s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
    .share-fly.left { left: auto; right: calc(100% + 8px); transform-origin: bottom right; animation-name: snagFlyInLeft; }
    .share-fly .lbl2 { color: #eef0f3; font-size: 13px; font-weight: 600; padding: 2px 10px 10px; }
    .share-fly .item { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border: 0; border-radius: 8px; background: transparent; color: #eef0f3; font-size: 13px; font-weight: 600; text-align: left; white-space: nowrap; cursor: pointer; animation: snagChipIn .22s ease both; }
    .share-fly .item:hover { background: rgba(255,255,255,0.08); }
    .share-fly .item img, .share-fly .item svg { width: 20px; height: 20px; border-radius: 5px; flex-shrink: 0; }
    @keyframes snagChipIn { from { opacity: 0; transform: translateX(-8px); } to { opacity: 1; transform: none; } }
    @keyframes snagFlyIn { from { opacity: 0; transform: translateX(-10px) scale(0.96); } to { opacity: 1; transform: none; } }
    @keyframes snagFlyInLeft { from { opacity: 0; transform: translateX(10px) scale(0.96); } to { opacity: 1; transform: none; } }
    .go { flex: 1; min-width: 0; padding: 11px 12px; border: 0; border-radius: 12px; cursor: pointer; background: linear-gradient(160deg,#c6f24d,#aee235); color: #17200a; display: flex; align-items: center; justify-content: space-between; gap: 8px; box-shadow: 0 10px 26px -12px rgba(198,242,77,0.55); transition: filter .15s, transform .1s; }
    .go:hover { filter: brightness(1.05); }
    .go:active { transform: translateY(1px); }
    .go:disabled { opacity: 0.5; cursor: not-allowed; filter: none; box-shadow: none; }
    .go .gl { font-weight: 800; font-size: 14px; }
    .go .gs { font-size: 10.5px; font-weight: 700; opacity: 0.7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: -0.01em; }

    /* message states (loading / not running / error) */
    .center { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 26px 14px; color: #a7adb7; text-align: center; }
    .spin { width: 22px; height: 22px; border: 2.5px solid rgba(255,255,255,0.15); border-top-color: #c6f24d; border-radius: 50%; animation: snagSpin 0.8s linear infinite; }
    @keyframes snagSpin { to { transform: rotate(360deg); } }
    .btn2 { padding: 9px 16px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.2); background: none; color: #eef0f3; font-size: 12.5px; font-weight: 600; cursor: pointer; }
    .btn2:hover { border-color: #c6f24d; }
    .accent2 { background: linear-gradient(160deg, #c6f24d, #aee235); color: #17200a; border: 0; font-weight: 800; }
    .err { color: #ff9d94; font-size: 12.5px; text-align: center; }

    @media (prefers-reduced-motion: reduce) {
      .panel, .panel.closing, .spin, .seg-ind, .qrow .radio::after, .share-fly, .share-fly .item { animation-duration: 0.001ms !important; transition: none !important; }
    }
  `

  let panel = null // { host, shadow, root, state..., destroy() }

  function closePanel(immediate) {
    if (!panel) return
    const p = panel
    panel = null
    p.cleanup()
    // Hand focus back to the button only when it was in the panel (Escape,
    // the close button); a click into the page's search box keeps its focus.
    if (document.activeElement === p.host && p.returnFocus && p.returnFocus.isConnected) {
      p.returnFocus.focus({ preventScroll: true })
    }
    if (immediate) p.host.remove()
    else {
      p.root.classList.add('closing')
      setTimeout(() => p.host.remove(), 170)
    }
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }

  // The panel is a page element anchored where its button was when clicked
  // (document coordinates): it scrolls with the page like the video does,
  // and once it has scrolled out of view it closes, leaving just the button.
  // Corner buttons open it leftwards under their right edge; the thumbnail
  // button sits top-left, so its panel grows to the right. Returns which
  // corner it grows from, for the open animation.
  function positionPanel(host, btn) {
    const r = btn.getBoundingClientRect()
    const fromLeft = btn.classList.contains('snag-thumb-btn') && r.left + PANEL_BASE_WIDTH + 8 <= innerWidth
    const preferred = fromLeft ? r.left : r.right - PANEL_BASE_WIDTH
    const left = Math.max(8, Math.min(preferred, innerWidth - PANEL_BASE_WIDTH - 8))
    const top = Math.max(8, r.top)
    host.style.left = left + scrollX + 'px'
    host.style.top = top + scrollY + 'px'
    return fromLeft ? 'top left' : 'top right'
  }

  // Window resized: keep the panel inside the page width.
  function clampPanel(host) {
    const left = parseFloat(host.style.left) || 8
    const maxLeft = scrollX + innerWidth - PANEL_BASE_WIDTH - 8
    host.style.left = Math.max(scrollX + 8, Math.min(left, maxLeft)) + 'px'
  }

  // Scrolled far enough that the panel is no longer on screen: fold it away.
  function panelScrolledAway(host) {
    const r = host.getBoundingClientRect()
    return r.bottom < -24 || r.top > innerHeight + 24
  }

  // `target` ({ url, title, thumbnail }) is set for thumbnail buttons, where
  // there is no <video> to derive the page URL and metadata from.
  function openPanel(btn, video, target) {
    closePanel(true)

    const host = el('div', 'snag-panel-host')
    host.dataset.snagPanel = 'true'
    host.style.cssText = `position:absolute;z-index:2147483647;width:${PANEL_BASE_WIDTH}px;`
    const shadow = host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(PANEL_CSS)
    shadow.adoptedStyleSheets = [sheet]

    const root = el('div', 'panel')
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-label', 'Snag download options')
    root.setAttribute('aria-modal', 'false')
    root.tabIndex = -1
    shadow.appendChild(root)
    document.documentElement.appendChild(host)
    root.style.transformOrigin = positionPanel(host, btn)
    btn.style.visibility = 'hidden'

    const pageUrl = (target ? target.url : resolveTargetUrl(video)) || location.href
    // `post` is what the page holds, `info` the video on screen in the panel;
    // `all` saves every video of the post the way that one is.
    const state = {
      post: null, info: null, all: false, defaults: null, kind: 'video',
      quality: 0, container: null,
      groups: [], selectedLangs: [],
      audioLang: null, audioFmt: 'mp3',
      busy: false, launched: false, wakeTimer: null
    }

    // ----- dismissal wiring -----
    const onDocClick = (e) => {
      if (!panel) return
      const path = e.composedPath ? e.composedPath() : []
      if (path.includes(host) || path.includes(btn)) return
      closePanel()
    }
    const onKey = (e) => { if (e.key === 'Escape') closePanel() }
    const onNav = () => closePanel(true)
    const onResize = () => clampPanel(host)
    let scrollCheck = 0
    const onScroll = () => {
      if (scrollCheck) return
      scrollCheck = requestAnimationFrame(() => {
        scrollCheck = 0
        if (panel && panel.host === host && panelScrolledAway(host)) closePanel()
      })
    }
    const outsideClickTimer = setTimeout(() => document.addEventListener('click', onDocClick, true), 0)
    document.addEventListener('keydown', onKey, true)
    addEventListener('popstate', onNav)
    addEventListener('yt-navigate-start', onNav, true)
    addEventListener('resize', onResize)
    addEventListener('scroll', onScroll, { passive: true, capture: true })
    document.addEventListener('fullscreenchange', onNav)

    panel = {
      host, root, pageUrl, anchor: btn, returnFocus: btn,
      cleanup: () => {
        if (btn.isConnected) btn.style.visibility = 'visible'
        if (state.wakeTimer) clearTimeout(state.wakeTimer)
        clearTimeout(outsideClickTimer)
        document.removeEventListener('click', onDocClick, true)
        document.removeEventListener('keydown', onKey, true)
        removeEventListener('popstate', onNav)
        removeEventListener('yt-navigate-start', onNav, true)
        removeEventListener('resize', onResize)
        removeEventListener('scroll', onScroll, true)
        if (scrollCheck) cancelAnimationFrame(scrollCheck)
        document.removeEventListener('fullscreenchange', onNav)
      }
    }
    const meta = target ? { title: target.title || '', thumbnail: target.thumbnail || null } : pageMeta(video)

    const LOGO = '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>'
    const STAR_ICON = '<svg class="star" viewBox="0 0 24 24" aria-label="Recommended" role="img"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z"/></svg>'
    const CONTAINER_HINTS = {
      mp4: 'MP4 with H.264 plays everywhere: phones, TVs, editors. Best default.',
      mkv: 'MKV holds any codec plus several audio tracks and subtitles in one file. Needed for dubs.',
      webm: 'WebM is the open format for VP9 and AV1. Browsers and most players.'
    }
    // Above 1080p YouTube has no H.264, so an MP4 there holds AV1. Instagram
    // and Facebook store many of theirs as VP9.
    function containerHint(c, row) {
      const codec = row && row.video && row.video.vcodec
      if (c === 'mp4' && codec === 'VP9') {
        return 'MP4 with VP9: plays on Windows, Android and in VLC; iPhones, some TVs and editors may not open it.'
      }
      if (c === 'mp4' && codec && codec !== 'H.264') {
        return `MP4 with ${codec}: plays on recent phones and PCs and in VLC; some TVs and editors cannot open it.`
      }
      return CONTAINER_HINTS[c] || c.toUpperCase()
    }
    const AUDIO_HINTS = {
      mp3: 'MP3 plays everywhere.',
      m4a: 'M4A (AAC): the same quality as MP3 at a smaller size; Apple-friendly.',
      opus: 'Opus makes the smallest files; modern players only.',
      best: 'Original keeps the source track as is, with no re-encoding.'
    }
    const SHARE_ICON = '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.6 6.8-4.2"/><path d="m8.6 13.4 6.8 4.2"/></svg>'
    const APP_ICONS = {
      telegram: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#2AABEE"/><path d="M5.4 11.6l11.6-4.5c.5-.2 1 .1.8.9l-2 9.3c-.1.7-.6.8-1.1.5l-3-2.2-1.5 1.4c-.2.2-.3.3-.6.3l.2-3.1 5.6-5.1c.2-.2 0-.3-.3-.1l-7 4.4-3-.9c-.7-.2-.7-.7.3-.9z" fill="#fff"/></svg>',
      windows: '<svg viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="5" fill="#0a5bd6"/><path d="M6 7.3l5-.7v5H6zM12 6.5l6-.9V11.6h-6zM6 12.4h5v5l-5-.7zM12 12.4h6v6l-6-.9z" fill="#fff"/></svg>'
    }
    // Logo for a share target: the built-in symbol, or the app's own icon
    // (a data: PNG from Snag) for programs the user added.
    function appIconNode(target) {
      if (target.kind === 'custom' && typeof target.icon === 'string' && target.icon.startsWith('data:image/')) {
        const img = document.createElement('img')
        img.alt = ''
        img.src = target.icon
        return img
      }
      const svg = APP_ICONS[target.kind]
      if (!svg) return null
      const span = document.createElement('span')
      span.innerHTML = svg
      return span.firstChild
    }
    const noMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

    function groupsByKey(info, keys) {
      return keys.map((key) => (info.audioGroups || []).find((g) => (g.language || '') === key)).filter(Boolean)
    }
    function selectedGroups() {
      return groupsByKey(state.info, state.selectedLangs)
    }

    function hostLabel() {
      return HOST.replace(/^www\./, '')
    }

    // Framerate shown next to the quality only when it beats standard 30.
    function fpsForHeight(height) {
      const at = (state.info.videoFormats || []).filter((f) => (f.height || 0) === height)
      const max = at.length ? Math.max(...at.map((f) => f.fps || 0)) : 0
      return max > 30 ? Math.round(max) : 0
    }

    // ----- message screens (loading / not running / error) -----
    function picture(src) {
      const img = document.createElement('img')
      img.alt = ''
      img.referrerPolicy = 'no-referrer'
      img.addEventListener('error', () => img.remove())
      img.src = src
      return img
    }

    function buildHead(title, thumbnail, line) {
      const head = el('div', 'head')
      if (thumbnail) {
        const thumb = el('span', 'thumb')
        thumb.appendChild(picture(thumbnail))
        head.appendChild(thumb)
      } else {
        const dot = el('span', 'dot')
        dot.innerHTML = LOGO
        head.appendChild(dot)
      }
      const txt = el('div', 'head-txt')
      txt.appendChild(el('div', 't', title || 'Snag'))
      if (line) txt.appendChild(el('div', 'm', line))
      const x = el('button', 'x', '✕')
      x.type = 'button'
      x.title = 'Close'
      x.setAttribute('aria-label', 'Close download options')
      x.addEventListener('click', () => closePanel())
      head.append(txt, x)
      return head
    }

    function renderMessage(children) {
      root.textContent = ''
      const head = buildHead(meta.title, meta.thumbnail, meta.title ? hostLabel() : '')
      const body = el('div', 'center')
      for (const n of children) body.appendChild(n)
      root.append(head, body)
    }

    function renderLoading(msg) {
      renderMessage([el('span', 'spin'), el('span', null, msg)])
    }

    function renderNotRunning(hint) {
      const strong = el('strong', null, "Snag isn't running")
      const line = el('span', null, hint || 'Start it once and downloads open right here.')
      const open = el('button', 'btn2 accent2', 'Open Snag')
      open.type = 'button'
      open.addEventListener('click', () => launchSnag(true))
      renderMessage([strong, line, open])
    }

    // Reloading an unpacked extension replaces its service worker immediately,
    // but Chrome leaves content scripts in already-open pages attached to the
    // retired extension context. Those scripts cannot message the new worker,
    // so this is a page-refresh problem rather than a stopped desktop app.
    function renderPageReloadRequired() {
      const strong = el('strong', null, 'Snag was updated')
      const line = el('span', null, 'Reload this page once to reconnect it to Snag.')
      const reload = el('button', 'btn2 accent2', 'Reload page')
      reload.type = 'button'
      reload.addEventListener('click', () => location.reload())
      renderMessage([strong, line, reload])
    }

    // Start the app through its snag://open link. The browser only allows a
    // protocol launch on a fresh user gesture, so this fires straight from
    // the click that opened the panel; while Snag boots the panel waits, then
    // continues with the analysis on its own.
    function launchSnag(force) {
      if (state.launched && !force) {
        renderNotRunning()
        return
      }
      state.launched = true
      renderLoading('Starting Snag…')
      try {
        location.href = 'snag://open'
      } catch {
        /* the wait below reports if nothing came up */
      }
      waitForSnag()
    }

    function waitForSnag() {
      if (state.wakeTimer) clearTimeout(state.wakeTimer)
      const deadline = Date.now() + 40000
      const check = async () => {
        if (!panel || panel.host !== host) return
        const res = await sendMessage({ type: 'snag:ping' })
        if (!panel || panel.host !== host) return
        if (res && res.error === 'extension') {
          state.wakeTimer = null
          renderPageReloadRequired()
          return
        }
        if (res && res.running) {
          state.wakeTimer = null
          void loadAndRender()
          return
        }
        if (Date.now() >= deadline) {
          state.wakeTimer = null
          renderNotRunning("Snag didn't start — is it installed?")
          return
        }
        state.wakeTimer = setTimeout(check, 1000)
      }
      state.wakeTimer = setTimeout(check, 1200)
    }

    function renderError(message) {
      const err = el('span', 'err', message)
      const retry = el('button', 'btn2', 'Try again')
      retry.type = 'button'
      // A failed read stays cached (so background prefetches do not repeat
      // it); trying again means reading the video afresh.
      retry.addEventListener('click', () => {
        analysisByUrl.delete(pageUrl)
        void start()
      })
      const app = el('button', 'btn2', 'Open in Snag app')
      app.type = 'button'
      app.addEventListener('click', () => { location.href = deepLink(pageUrl); closePanel() })
      renderMessage([err, retry, app])
    }

    // ----- the picker itself (header stays, middle collapses on download) -----
    function renderReady() {
      const stripWas = root.querySelector('.strip')
      const stripTop = stripWas && stripWas.scrollTop
      root.textContent = ''

      // Header: thumbnail + title + duration/site.
      const line = []
      if (state.info.durationString) line.push(state.info.durationString)
      else if (state.info.isLive) line.push('Live')
      if (isVideoOnlySource(state.info)) line.push('Video only')
      line.push(hostLabel())
      const head = buildHead(state.info.title, state.info.thumbnail || meta.thumbnail, line.join(' · '))

      // A post with several videos: pick one, or all of them.
      const items = state.post.items || []
      const strip = el('div', 'strip')
      strip.setAttribute('role', 'group')
      strip.setAttribute('aria-label', 'Videos')
      const allBtn = el('button', 'sv all', (state.post.moreItems ? 'First ' : 'All ') + items.length)
      allBtn.type = 'button'
      allBtn.addEventListener('click', () => choose(state.info, true))
      const itemBtns = items.map((item) => {
        const b = el('button', 'sv')
        b.type = 'button'
        b.title = item.title
        b.setAttribute('aria-label', item.title)
        if (item.thumbnail) b.appendChild(picture(item.thumbnail))
        if (item.durationString) b.appendChild(el('span', 'd num', item.durationString))
        b.addEventListener('click', () => choose(item, false))
        return b
      })
      strip.append(allBtn, ...itemBtns)
      function choose(item, all) {
        if (state.busy) return
        closeShareFly()
        state.all = all
        if (item !== state.info) return showVideo(item)
        markStrip()
        updateGo()
      }
      function markStrip() {
        const mark = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)) }
        mark(allBtn, state.all)
        itemBtns.forEach((b, i) => mark(b, state.all || items[i] === state.info))
      }
      markStrip()

      // Middle: Video/Audio toggle + the active view. Collapses while downloading.
      const mid = el('div', 'mid')
      const seg = el('div', 'seg')
      const segInd = el('span', 'seg-ind')
      const vTab = el('button', 'on', 'Video')
      vTab.type = 'button'
      const aTab = el('button', null, 'Audio')
      aTab.type = 'button'
      seg.append(segInd, vTab, aTab)
      const videoView = el('div', null)
      const audioView = el('div', 'audio-view')
      audioView.style.display = 'none'
      if (state.groups.length) mid.appendChild(seg)
      mid.append(videoView, audioView)

      // Footer: Download, and a small Share button (download, then hand the
      // file to a share app). Progress lives in the corner toast.
      const foot = el('div', 'foot')
      const footRow = el('div', 'foot-row')
      const go = el('button', 'go')
      go.type = 'button'
      const goLabel = el('span', 'gl', 'Download')
      go.append(goLabel)
      const goSub = el('span', 'gs num')
      go.append(goSub)
      const shareBtn = el('button', 'share')
      shareBtn.type = 'button'
      shareBtn.innerHTML = SHARE_ICON
      footRow.append(go, shareBtn)
      foot.append(footRow)

      // The chooser is a second card beside the panel, level with its bottom
      // edge (next to the Share button): a sibling inside the shadow root, so
      // the panel's own scrolling cannot clip it. It slides out to the right, or to the left when the
      // panel sits at the right edge of the window.
      let shareFly = null
      function closeShareFly() {
        if (shareFly) shareFly.remove()
        shareFly = null
      }
      function openShareFly(list) {
        closeShareFly()
        const fly = el('div', 'share-fly')
        fly.setAttribute('role', 'menu')
        fly.setAttribute('aria-label', 'Share with')
        fly.appendChild(el('span', 'lbl2', 'Share with'))
        list.forEach((t, i) => {
          const item = el('button', 'item')
          item.type = 'button'
          item.setAttribute('role', 'menuitem')
          const icon = appIconNode(t)
          if (icon) item.appendChild(icon)
          item.appendChild(document.createTextNode(t.label))
          item.style.animationDelay = 40 + i * 35 + 'ms'
          item.addEventListener('click', () => {
            closeShareFly()
            void enqueue({ shareWhenDone: true, shareTarget: t.id })
          })
          fly.appendChild(item)
        })
        const hostRect = host.getBoundingClientRect()
        shadow.appendChild(fly)
        const width = fly.getBoundingClientRect().width
        if (hostRect.right + 8 + width > innerWidth - 8 && hostRect.left - 8 - width >= 8) fly.classList.add('left')
        shareFly = fly
      }
      root.addEventListener('scroll', closeShareFly, { passive: true })

      function shareTargets() {
        const list = state.defaults && state.defaults.shareTargets
        return Array.isArray(list) ? list.filter((t) => t && typeof t.id === 'string') : []
      }
      const targets = shareTargets()
      shareBtn.title =
        state.defaults && state.defaults.shareAsk && targets.length > 1
          ? 'Download, then share…'
          : 'Download, then share with ' + (targets[0] ? targets[0].label : 'the Windows share panel')
      shareBtn.setAttribute('aria-label', shareBtn.title)
      shareBtn.addEventListener('click', () => {
        const list = shareTargets()
        if (state.defaults && state.defaults.shareAsk && list.length > 1) {
          if (shareFly) closeShareFly()
          else openShareFly(list)
          return
        }
        void enqueue({ shareWhenDone: true, shareTarget: list[0] ? list[0].id : undefined })
      })

      root.append(head, ...(items.length ? [strip] : []), mid, foot)
      // A long post opens with the video on screen in view, and stays where it
      // was scrolled to when another one is picked.
      const chosen = itemBtns[items.indexOf(state.info)]
      strip.scrollTop = stripTop ?? (chosen ? chosen.offsetTop - 47 : 0)

      // ---- resolution + container data for this video ----
      const heights = availableHeights(state.info, selectedGroups())
      const rowsByHeight = new Map()
      for (const h of heights) rowsByHeight.set(h, rowsForQuality(state.info, selectedGroups(), h))

      if (!heights.includes(state.quality)) state.quality = heights[0] || 0
      ensureContainer()

      function ensureContainer() {
        const rows = rowsByHeight.get(state.quality) || []
        if (!rows.some((r) => r.container === state.container)) {
          const rec = recommendedRow(rows, selectedGroups().length >= 2, state.defaults?.preferredContainer || 'mp4')
          state.container = rec ? rec.container : (rows[0] && rows[0].container) || null
        }
      }

      function qualityName(height) {
        const row = (rowsByHeight.get(height) || [])[0]
        return qualityLabel(height && row ? shortSide(row.video) : 0)
      }

      function sizeText(height, container) {
        const rows = rowsByHeight.get(height) || []
        const row = rows.find((r) => r.container === container) || rows[0]
        return row ? formatBytes(row.total) : '—'
      }

      function updateGo() {
        goLabel.textContent = state.busy ? 'Adding…'
          : state.all ? 'Download all ' + items.filter(requestFor).length : 'Download'
        shareBtn.style.display = state.all ? 'none' : ''
        if (state.kind === 'video') {
          const rows = rowsByHeight.get(state.quality) || []
          go.disabled = state.busy || !rows.some((r) => r.container === state.container)
          shareBtn.disabled = go.disabled
          goSub.textContent =
            qualityName(state.quality) + ' · ' + (state.container || '').toUpperCase() +
            (state.all ? '' : ' · ' + sizeText(state.quality, state.container))
        } else {
          go.disabled = state.busy || !state.groups.length
          shareBtn.disabled = go.disabled
          const label = state.audioFmt === 'best' ? 'Original' : state.audioFmt.toUpperCase()
          const grp = state.groups.find((g) => (g.language || '') === state.audioLang)
          const lang = state.groups.length >= 2 && grp ? ' · ' + langLabel(grp.language) : ''
          goSub.textContent = label + lang
        }
      }

      // ---- video tab: quality rows with one travelling set of format chips ----
      function buildVideoView() {
        videoView.textContent = ''
        const list = el('div', 'list')
        videoView.appendChild(list)
        const rowEls = []
        const sizeEls = []

        const chips = el('span', 'fchips')
        let chipEls = {}

        function buildChips(containers) {
          for (const btn2 of Object.values(chipEls)) btn2.remove()
          chipEls = {}
          const rows = rowsByHeight.get(state.quality) || []
          const rec = recommendedRow(rows, selectedGroups().length >= 2, state.defaults?.preferredContainer || 'mp4')
          for (const c of containers) {
            const b = el('button', 'fchip' + (c === state.container ? ' on' : ''), c.toUpperCase())
            b.type = 'button'
            if (rec && rec.container === c) b.insertAdjacentHTML('afterbegin', STAR_ICON)
            b.title = containerHint(c, rows.find((r) => r.container === c)) + '\n' + sizeText(state.quality, c)
            b.addEventListener('click', (e) => {
              e.stopPropagation()
              if (state.container === c) return
              state.container = c
              for (const [k, elc] of Object.entries(chipEls)) elc.classList.toggle('on', k === c)
              for (const s of sizeEls) s.el.textContent = sizeText(s.height, c)
              updateGo()
            })
            chipEls[c] = b
            chips.appendChild(b)
          }
        }

        const containersFor = (height) => (rowsByHeight.get(height) || []).map((r) => r.container)
        const placeChips = (height) => {
          const row = rowEls[heights.indexOf(height)]
          if (row) row.insertBefore(chips, row.querySelector('.size'))
        }

        function selectQuality(height) {
          if (state.quality === height) return
          const from = chips.getBoundingClientRect()
          rowEls[heights.indexOf(state.quality)]?.classList.remove('on')
          state.quality = height
          ensureContainer()
          rowEls[heights.indexOf(height)]?.classList.add('on')
          buildChips(containersFor(height))
          placeChips(height)
          for (const s of sizeEls) s.el.textContent = sizeText(s.height, state.container)
          const to = chips.getBoundingClientRect()
          const dx = from.left - to.left
          const dy = from.top - to.top
          if (!noMotion && (dx || dy)) {
            chips.animate(
              [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
              { duration: 240, easing: 'cubic-bezier(.3,.8,.3,1)' }
            )
          }
          updateGo()
        }

        heights.forEach((height) => {
          const row = el('div', 'qrow' + (height === state.quality ? ' on' : ''))
          row.setAttribute('role', 'button')
          row.tabIndex = 0
          const strong = el('strong', null, qualityName(height))
          const fps = fpsForHeight(height)
          if (fps) strong.appendChild(el('em', null, String(fps)))
          const q = el('span', 'q')
          q.appendChild(strong)
          const size = el('span', 'size num', sizeText(height, state.container))
          row.append(el('span', 'radio'), q, size)
          row.addEventListener('click', () => selectQuality(height))
          row.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectQuality(height) }
          })
          rowEls.push(row)
          sizeEls.push({ el: size, height })
          list.appendChild(row)
        })

        if (!heights.length) list.appendChild(el('div', 'err', 'No compatible video formats.'))

        buildChips(containersFor(state.quality))
        if (heights.length) placeChips(state.quality)
      }

      // ---- audio tab: output format, plus language when the video is multi-dub ----
      function buildAudioView() {
        audioView.textContent = ''
        const fgroup = el('div', 'group')
        fgroup.appendChild(el('div', 'lbl2', 'Format'))
        const fmts = el('div', 'chips')
        for (const f of ['mp3', 'm4a', 'opus', 'best']) {
          const p = el('button', 'chip' + (state.audioFmt === f ? ' on' : ''), f === 'best' ? 'Original' : f.toUpperCase())
          p.type = 'button'
          if (f === 'mp3') p.insertAdjacentHTML('afterbegin', STAR_ICON)
          p.title = AUDIO_HINTS[f] || ''
          p.addEventListener('click', () => { state.audioFmt = f; buildAudioView(); updateGo() })
          fmts.appendChild(p)
        }
        fgroup.appendChild(fmts)
        audioView.appendChild(fgroup)

        if (state.groups.length >= 2) {
          const lgroup = el('div', 'group')
          lgroup.appendChild(el('div', 'lbl2', 'Language'))
          const favorites = (state.defaults?.favorites || []).map(langBase).filter(Boolean)
          if (!favorites.length) {
            const prompt = el('div', 'lang-pref')
            prompt.appendChild(el('p', null, 'Set your preferred audio language in Settings.'))
            const settings = el('button', 'btn2 accent2', 'Open Settings')
            settings.type = 'button'
            settings.addEventListener('click', async () => {
              const res = await sendMessage({ type: 'snag:open-settings', section: 'languages' })
              if (res && res.ok) closePanel()
            })
            prompt.appendChild(settings)
            lgroup.appendChild(prompt)
          } else {
            const preferred = state.groups.filter((g) => favorites.includes(langBase(g.language)))
            const visible = preferred.length
              ? preferred
              : state.groups.filter((g) => (g.language || '') === state.audioLang).slice(0, 1)
            const langs = el('div', 'chips')
            for (const g of visible) {
              const key = g.language || ''
              const p = el('button', 'chip' + (state.audioLang === key ? ' on' : ''), langLabel(g.language) + (g.isDefault ? ' ★' : ''))
              p.type = 'button'
              p.addEventListener('click', () => { state.audioLang = key; buildAudioView(); updateGo() })
              langs.appendChild(p)
            }
            lgroup.appendChild(langs)
          }
          audioView.appendChild(lgroup)
        }
      }

      function switchTab(kind) {
        if (state.kind === kind) return
        state.kind = kind
        seg.classList.toggle('audio', kind === 'audio')
        vTab.classList.toggle('on', kind === 'video')
        aTab.classList.toggle('on', kind === 'audio')
        videoView.style.display = kind === 'video' ? '' : 'none'
        audioView.style.display = kind === 'audio' ? '' : 'none'
        updateGo()
      }
      vTab.addEventListener('click', () => switchTab('video'))
      aTab.addEventListener('click', () => switchTab('audio'))


      // The choice on screen as a request for one of the post's videos: its own
      // streams, or the nearest it comes to them. Null when it has none.
      function requestFor(info) {
        const same = groupsByKey(info, state.kind === 'video' ? state.selectedLangs : [state.audioLang])
        const groups = same.length ? same : groupsByKey(info, favoriteLanguages(info))
        const source = { url: info.url, playlistItem: info.item, title: info.title, thumbnail: info.thumbnail }
        if (state.kind === 'video') {
          const shown = (rowsByHeight.get(state.quality) || []).find((r) => r.container === state.container)
          const chosen = info === state.info || !shown
            ? shown
            : matchingRow(info, groups, shortSide(shown.video), state.container, state.defaults?.preferredContainer || 'mp4')
          if (!chosen) return null
          return {
            ...source,
            kind: 'video',
            videoFormatId: chosen.video.formatId,
            audioFormatId: chosen.tracks[0] ? chosen.tracks[0].formatId : undefined,
            audioFormatIds: chosen.tracks.length >= 2 ? chosen.tracks.map((t) => t.formatId) : undefined,
            mergeContainer: chosen.container,
            audioLanguage: chosen.tracks[0] ? chosen.tracks[0].language : null,
            selectionLabel:
              chosen.video.qualityLabel + ' · ' + chosen.container.toUpperCase() +
              (chosen.tracks.length >= 2
                ? ' · ' + chosen.tracks.map((t) => LANG_NAMES[langBase(t.language)] || langBase(t.language).toUpperCase()).join(' + ') + ' audio'
                : '')
          }
        }
        const group = groups[0]
        return group ? {
          ...source,
          kind: 'audio',
          audioFormatId: group.formats[0] ? group.formats[0].formatId : undefined,
          audioLanguage: group.language,
          audioOutputFormat: state.audioFmt,
          selectionLabel: state.audioFmt === 'best' ? 'Original' : state.audioFmt.toUpperCase()
        } : null
      }

      // `extra` merges into the request: { shareWhenDone, shareTarget } for the
      // Share button.
      async function enqueue(extra) {
        if (state.busy) return
        const requests = (state.all ? items : [state.info]).map(requestFor)
        if (!requests.some(Boolean)) return
        state.busy = true
        updateGo()

        const added = []
        let res = null
        for (const [i, request] of requests.entries()) {
          if (!request) continue
          Object.assign(request, extra)
          res = await sendMessage({ type: 'snag:enqueue', request })
          if (!res.ok || !res.data || !res.data.ok || !res.data.jobId) break
          added.push({ jobId: res.data.jobId, request, from: state.all ? itemBtns[i] : null })
          res = null
        }
        state.busy = false
        if (!panel || panel.host !== host) return
        // The thumbnail flies from the panel into the corner toast, which
        // then follows the download; the panel itself is done.
        for (const { jobId, request, from } of added) {
          trackDownload(
            jobId,
            {
              title: request.title || meta.title,
              thumbnail: request.thumbnail || meta.thumbnail,
              label: request.selectionLabel + (request.shareWhenDone ? ' · then share' : '')
            },
            from || head.querySelector('.thumb') || head.querySelector('.dot')
          )
        }
        if (!res) {
          closePanel()
        } else if (res.error === 'extension') {
          renderPageReloadRequired()
        } else if (res.error === 'not-running') {
          updateGo()
          launchSnag()
        } else {
          updateGo()
          renderError((res.data && res.data.error) || 'Could not add the download.')
        }
      }

      go.addEventListener('click', () => void enqueue(null))

      buildVideoView()
      buildAudioView()
      updateGo()
    }

    async function start() {
      renderLoading('Reading video…')
      const ping = await sendMessage({ type: 'snag:ping' })
      if (!panel || panel.host !== host) return
      if (ping && ping.error === 'extension') {
        renderPageReloadRequired()
        return
      }
      if (!ping || !ping.running) {
        launchSnag()
        return
      }
      await loadAndRender()
    }

    async function loadAndRender() {
      renderLoading('Reading video…')
      const [defaultsRes, analyzeRes] = await Promise.all([
        sendMessage({ type: 'snag:defaults' }),
        requestAnalysis(pageUrl)
      ])
      if (!panel || panel.host !== host) return
      if (analyzeRes.error === 'extension') {
        renderPageReloadRequired()
        return
      }
      if (analyzeRes.error === 'not-running') {
        launchSnag()
        return
      }
      if (analyzeRes.error === 'not-paired') {
        renderNotRunning('Snag is running but refused the connection. Reload the extension once.')
        return
      }
      if (analyzeRes.error === 'timeout') {
        renderError('Snag is taking unusually long to read this video. Try again in a moment.')
        return
      }
      if (analyzeRes.error === 'interrupted') {
        renderError('Lost the connection to Snag while reading this video.')
        return
      }
      const data = analyzeRes.data
      if (!data || !data.ok || !data.info) {
        renderError((data && data.error) || 'Could not read this video.')
        return
      }
      state.post = data.info
      state.all = false
      state.defaults = defaultsRes.ok ? defaultsRes.data : null
      const prefAudio = state.defaults?.preferredAudioFormat
      state.audioFmt = ['mp3', 'm4a', 'opus', 'best'].includes(prefAudio) ? prefAudio : 'mp3'
      const slide = Number(new URLSearchParams(location.search).get('img_index'))
      showVideo(data.info.items ? clickedVideo(data.info.items, video || {}, slide) : data.info)
    }

    // Languages that get merged as switchable tracks come from the app's
    // saved favorites — the panel no longer asks; it just applies them.
    function favoriteLanguages(info) {
      const groups = info.audioGroups || []
      const favs = (state.defaults?.favorites || ['en']).map(langBase)
      const picked = []
      for (const base of favs) {
        const g = groups.find((x) => x.language && langBase(x.language) === base)
        if (g && !picked.includes(g.language || '')) picked.push(g.language || '')
      }
      if (picked.length && !state.defaults?.multiAudioEnabled) picked.splice(1)
      if (!picked.length && groups.length) {
        const def = groups.find((g) => langBase(g.language) === 'en') || groups.find((g) => g.isDefault) || groups[0]
        picked.push(def.language || '')
      }
      return picked
    }

    function showVideo(info) {
      state.info = info
      state.groups = info.audioGroups || []
      state.selectedLangs = favoriteLanguages(info)
      state.audioLang = state.selectedLangs[0] ?? null

      // Default to the top resolution; pick the container Snag recommends
      // (MKV when merging 2+ languages, otherwise MP4 / the saved preference).
      state.quality = availableHeights(info, selectedGroups())[0] || 0
      const topRows = rowsForQuality(state.info, selectedGroups(), state.quality)
      const rec = recommendedRow(topRows, selectedGroups().length >= 2, state.defaults?.preferredContainer || 'mp4')
      state.container = rec ? rec.container : (topRows[0] && topRows[0].container) || null
      state.kind = 'video'
      renderReady()
      requestAnimationFrame(() => root.focus({ preventScroll: true }))
    }

    void start()
  }

  // ---------- Floating button (unchanged behavior, new click target) ----------

  function targetUrlFor(btn) {
    return btn._snagTarget ? btn._snagTarget.url : resolveTargetUrl(btn._snagVideo)
  }

  function makeButton(video) {
    const btn = document.createElement('button')
    btn._snagVideo = video
    btn.className = 'snag-dl-btn'
    btn.type = 'button'
    btn.title = 'Download with Snag'
    btn.setAttribute('aria-label', 'Download with Snag')
    // Hovering is a strong hint that a click is coming: start (or reuse) the
    // analysis right away so the picker is ready when the panel opens.
    btn.addEventListener('pointerenter', (e) => {
      const url = targetUrlFor(btn)
      if (e.isTrusted && url && !analysisByUrl.has(url)) void requestAnalysis(url)
    })
    btn.addEventListener(
      'click',
      (e) => {
        e.preventDefault()
        e.stopPropagation()
        // Only a real click: a page must not be able to start downloads by
        // scripting a click on Snag's button.
        if (!e.isTrusted || !targetUrlFor(btn)) return
        if (panel) {
          if (panel.anchor === btn) closePanel()
          else {
            closePanel(true)
            openPanel(btn, btn._snagVideo, btn._snagTarget)
          }
        } else openPanel(btn, btn._snagVideo, btn._snagTarget)
      },
      true
    )
    return btn
  }

  const MINW = MIN_WIDTH
  const MINH = MIN_HEIGHT

  // ---------- Videos inside shadow DOM (Reddit's shreddit-player) ----------

  // A component's shadow root, open or closed (content scripts may read
  // closed ones through chrome.dom).
  function shadowRootOf(el) {
    try {
      if (chrome.dom && chrome.dom.openOrClosedShadowRoot) return chrome.dom.openOrClosedShadowRoot(el) || null
    } catch {
      /* not an element that can host a shadow root */
    }
    return el.shadowRoot || null
  }

  // Parent in the flattened tree: from the top of a shadow tree on to its host.
  function composedParent(node) {
    if (node.parentElement) return node.parentElement
    const parent = node.parentNode
    return parent && parent.host ? parent.host : null
  }

  // Node.contains and closest stop at shadow boundaries; players built from
  // components do not.
  function composedContains(ancestor, node) {
    for (let n = node; n; n = n.parentNode || n.host) if (n === ancestor) return true
    return false
  }
  function composedClosest(node, selector) {
    for (let n = node, i = 0; n && i < 60; n = composedParent(n), i++) if (n.matches && n.matches(selector)) return n
    return null
  }

  // Shadow roots that hold a <video>. The page-wide MutationObserver never
  // sees inside shadow trees, so they are found by a walk. Every root the
  // walk passes is watched: changes inside a player move its button, and an
  // element added anywhere (a new post, a player putting in its <video>)
  // calls for another walk.
  const videoRoots = new Set()
  let watchedRoots = new WeakSet()
  let shadowScanAt = -Infinity
  let shadowDirty = true
  function addsElements(records) {
    for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) return true
    return false
  }
  const rootObserver = new MutationObserver((records) => {
    if (!shadowDirty && addsElements(records)) shadowDirty = true
    for (const record of records) {
      if (videoRoots.has(record.target.getRootNode())) {
        schedule()
        break
      }
    }
  })

  function scanShadowRoots() {
    shadowScanAt = performance.now()
    shadowDirty = false
    videoRoots.clear()
    const visit = (scope, depth) => {
      for (const el of scope.querySelectorAll('*')) {
        if (!el.localName.includes('-')) continue
        const root = shadowRootOf(el)
        if (!root) continue
        if (!watchedRoots.has(root)) {
          watchedRoots.add(root)
          rootObserver.observe(root, { childList: true, subtree: true })
        }
        if (root.querySelector('video')) videoRoots.add(root)
        if (depth < 3) visit(root, depth + 1)
      }
    }
    visit(document, 0)
  }

  // A page built from components (Reddit) is walked again two seconds after
  // elements were added; otherwise, and where the videos are ordinary
  // elements, every ten seconds, which also catches components that attach
  // their shadow root late.
  function maybeScanShadowRoots() {
    if (performance.now() - shadowScanAt < (shadowDirty && !liveVideos.length ? 2000 : 10000)) return
    const before = videoRoots.size
    scanShadowRoots()
    if (videoRoots.size || before) schedule()
  }

  function collectVideos() {
    const list = [...document.querySelectorAll('video')]
    for (const root of videoRoots) {
      if (root.host && root.host.isConnected) list.push(...root.querySelectorAll('video'))
    }
    return list
  }

  // What is under a point. document.elementsFromPoint stops at a shadow
  // host; for video players it continues inside, so their <video> and their
  // own controls are seen rather than just the host element.
  function stackAt(x, y) {
    let stack
    try {
      stack = document.elementsFromPoint(x, y)
    } catch {
      return []
    }
    return videoRoots.size ? expandStack(stack, x, y, 0) : stack
  }

  function expandStack(stack, x, y, depth) {
    const out = []
    for (const node of stack) {
      if (depth < 4 && node.localName && node.localName.includes('-')) {
        const root = shadowRootOf(node)
        if (root && (videoRoots.has(root) || videoRoots.has(node.getRootNode()))) {
          const inner = root.elementsFromPoint(x, y).filter((el) => el !== node && root.contains(el))
          out.push(...expandStack(inner, x, y, depth + 1))
        }
      }
      out.push(node)
    }
    return out
  }

  function eligible(video) {
    if (disabled || document.fullscreenElement) return false
    if (!video.isConnected) return false
    const rect = video.getBoundingClientRect()
    if (rect.width < MINW || rect.height < MINH) return false
    if (rect.bottom < 0 || rect.right < 0) return false
    if (rect.top > innerHeight || rect.left > innerWidth) return false
    const style = getComputedStyle(video)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    return true
  }

  // Player controls the button must never sit on top of (mute/captions on
  // YouTube's hover previews, share or settings on other players). The button
  // goes below the whole cluster of controls in its column — never wedged in
  // between two of them — and stays at the corner when the corner is free.
  const CONTROL_SELECTOR =
    'button, a[href], input, select, textarea, [role="button"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="link"], [role="checkbox"], [role="switch"]'
  const PROBE_STEP = 8
  const PROBE_LIMIT = 220
  const CLUSTER_GAP = 6
  const PLACEMENT_RECHECK_MS = 1500
  // Anything larger than this under the button is a wrapper or a card link,
  // not an overlay control (mute, captions, share are all well under it).
  const MAX_CONTROL_SIZE = 120

  // Small things drawn on the picture (a "CC" or "HD" badge, a live label)
  // are in the way too, even when they are not buttons — as long as they
  // are actually showing.
  function badgeAt(node, video) {
    if (!(node instanceof Element) || node === video || (video && composedContains(node, video))) return null
    const r = node.getBoundingClientRect()
    if (r.width < 8 || r.height < 8 || r.width > MAX_CONTROL_SIZE || r.height > MAX_CONTROL_SIZE) return null
    if (!node.textContent.trim() && !/^(img|svg|canvas)$/i.test(node.tagName) && !node.querySelector('img, svg')) return null
    for (let el = node, i = 0; el && i < 5; el = composedParent(el), i++) {
      if (video && composedContains(el, video)) break
      const style = getComputedStyle(el)
      if (style.visibility === 'hidden' || parseFloat(style.opacity) < 0.2) return null
    }
    return node
  }

  function controlAt(x, y, btn, video) {
    for (const node of stackAt(x, y)) {
      if (node === btn || (node.dataset && node.dataset.snagPanel)) continue
      if (node.classList && node.classList.contains('snag-dl-btn')) continue
      if (node === video) return null
      const control = node.closest ? node.closest(CONTROL_SELECTOR) : null
      // A link wrapping the whole player is not a control in the way, but a
      // badge drawn inside it still is.
      if (!control || (video && composedContains(control, video))) {
        const badge = badgeAt(node, video)
        if (badge) return badge
        if (control) return null
        continue
      }
      // Neither is any card-sized element.
      const r = control.getBoundingClientRect()
      if (r.width > MAX_CONTROL_SIZE || r.height > MAX_CONTROL_SIZE) return null
      return control
    }
    return null
  }

  // Bars fixed to the top of the viewport (YouTube's masthead) float above a
  // scrolled player; the button must not slide underneath them.
  function fixedTopInset(x, video) {
    let stack
    try {
      stack = document.elementsFromPoint(x, 4)
    } catch {
      return 0
    }
    let inset = 0
    for (const node of stack) {
      if (!(node instanceof Element) || node === document.documentElement || node === document.body) continue
      if (node === video || (video && composedContains(node, video))) continue
      if (node.classList && node.classList.contains('snag-dl-btn')) continue
      if (node.dataset && node.dataset.snagPanel) continue
      const pos = getComputedStyle(node).position
      if (pos !== 'fixed' && pos !== 'sticky') continue
      const r = node.getBoundingClientRect()
      if (r.top <= 4 && r.bottom > inset && r.bottom < innerHeight * 0.4) inset = r.bottom
    }
    return inset
  }

  // Boxes to look through around a video. Instagram wraps its videos in 17.
  const MAX_NESTING = 40

  // The element that holds a video together with its own overlay controls:
  // YouTube's player box (the whole miniplayer, whose resize strip runs
  // along the picture's top edge), elsewhere the outermost ancestor that is
  // still about the video's size (controls sit inside it, next to the <video>).
  function playerOf(video) {
    const yt = video.closest('ytd-miniplayer') || video.closest('.html5-video-player')
    if (yt) return yt
    const v = video.getBoundingClientRect()
    let box = composedParent(video) || video
    for (let node = composedParent(video), i = 0; node && i < MAX_NESTING; node = composedParent(node), i++) {
      const r = node.getBoundingClientRect()
      // Further out only wrappers of the video's own size still belong to it.
      const near = i < 6
      if (!near && node === document.body) break
      if (r.width > v.width + (near ? 60 : 4) || r.height > v.height + (near ? 160 : 4)) break
      box = node
    }
    return box
  }

  // Menus, dialogs and pop-ups — the page's own or the player's — that can
  // open on top of a video.
  const POPUP_SELECTOR =
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"], dialog, tp-yt-iron-dropdown, .ytp-popup, .ytp-contextmenu'

  function topmostPageElement(x, y) {
    for (const node of stackAt(x, y)) {
      if (node.classList && node.classList.contains('snag-dl-btn')) continue
      if (node.dataset && node.dataset.snagPanel) continue
      return node
    }
    return null
  }

  // The button sits at the top of the page's stacking order, so it would
  // float above anything the page opens over the video (YouTube's menus and
  // Share dialog, cookie banners, sign-in prompts). Instead it steps aside
  // whenever something other than the player itself covers its spot.
  // `owner` is the video (or thumbnail) the button belongs to: a dialog that
  // contains it (a lightbox showing the video) is not in the way; `belongs`
  // says whether an element is part of what the button sits on.
  // `outer` names the tab's corner that sits on the player's own (often
  // rounded) corner: a point there can land beside the rounding, on the page
  // behind it (Reddit's whole-card link), so it is not tested.
  function coveredSpot(left, top, width, height, owner, belongs, outer) {
    const center = [left + width / 2, top + height / 2]
    const topLeft = [left + 4, top + 4]
    const topRight = [left + width - 4, top + 4]
    const bottomLeft = [left + 4, top + height - 4]
    const bottomRight = [left + width - 4, top + height - 4]
    const points =
      outer === 'top-right'
        ? [center, topLeft, bottomRight]
        : outer === 'top-left'
          ? [center, topRight, bottomLeft]
          : [center, bottomLeft, topRight]
    for (const [x, y] of points) {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const node = topmostPageElement(x, y)
      if (!node) continue
      const popup = composedClosest(node, POPUP_SELECTOR)
      if ((popup && !composedContains(popup, owner)) || !belongs(node)) return true
    }
    return false
  }

  // Corner radius of the player where the tab sits, so the tab's outer
  // corner follows the rounded edge instead of poking out of it.
  function cornerRadius(video, rect, corner) {
    for (let node = video, i = 0; node && i < MAX_NESTING; node = composedParent(node), i++) {
      const r = node.getBoundingClientRect()
      const alignedX = corner === 'right' ? Math.abs(r.right - rect.right) < 2 : Math.abs(r.left - rect.left) < 2
      if (!alignedX || Math.abs(r.top - rect.top) > 2) continue
      const style = getComputedStyle(node)
      const radius = parseFloat(corner === 'right' ? style.borderTopRightRadius : style.borderTopLeftRadius)
      if (radius > 0) return Math.min(radius, 16)
    }
    return 0
  }

  // Whether a box holds the fixed and absolutely placed boxes inside it even
  // without being positioned itself.
  function anchorsPlaced(style) {
    return (
      [style.transform, style.translate, style.rotate, style.scale, style.filter, style.backdropFilter, style.perspective].some((v) => v && v !== 'none') ||
      /transform|translate|rotate|scale|filter|perspective/.test(style.willChange) ||
      /layout|paint|strict|content/.test(style.contain) ||
      style.contentVisibility === 'auto'
    )
  }

  // The part of a video that can actually be seen: hover previews and some
  // players crop a larger <video> behind an overflow-hidden frame, and the
  // button belongs in the corner of the visible picture, not the hidden one.
  function visibleRect(video) {
    const b = video.getBoundingClientRect()
    const r = { left: b.left, top: b.top, right: b.right, bottom: b.bottom }
    // A fixed player (a news site's floating mini player) is not clipped by
    // the page it floats above, only by its own frame; an absolutely placed one
    // only from the box it is placed in outwards. The page's own scrolling
    // (body) clips nothing.
    let position = getComputedStyle(video).position
    let node = composedParent(video)
    for (let i = 0; node && node !== document.body && i < MAX_NESTING; i++, node = composedParent(node)) {
      const style = getComputedStyle(node)
      const holds =
        (position !== 'absolute' && position !== 'fixed') || (position === 'absolute' && style.position !== 'static') || anchorsPlaced(style)
      if (holds) position = style.position
      const clips = holds && (style.overflowX !== 'visible' || style.overflowY !== 'visible')
      if (!clips && style.clipPath === 'none') continue
      const c = node.getBoundingClientRect()
      if (c.width === 0 || c.height === 0) continue
      r.left = Math.max(r.left, c.left)
      r.top = Math.max(r.top, c.top)
      r.right = Math.min(r.right, c.right)
      r.bottom = Math.min(r.bottom, c.bottom)
    }
    r.width = Math.max(0, r.right - r.left)
    r.height = Math.max(0, r.bottom - r.top)
    return r
  }

  // Offset below `baseTop` at which the button clears every overlay control
  // in its column — the fallback when there is no room beside them.
  function clearOffset(left, baseTop, maxTop, btn, video) {
    const x = left + BTN_W / 2
    const rects = []
    const seen = new Set()
    const limit = Math.min(baseTop + PROBE_LIMIT, maxTop + BTN_H)
    for (let y = baseTop; y <= limit; y += PROBE_STEP) {
      const control = controlAt(x, y, btn, video)
      if (control && !seen.has(control)) {
        seen.add(control)
        rects.push(control.getBoundingClientRect())
      }
    }
    let top = baseTop
    for (let guard = 0; guard < 12; guard++) {
      const hit = rects.filter((r) => r.top < top + BTN_H + CLUSTER_GAP && r.bottom > top - CLUSTER_GAP)
      if (!hit.length) break
      top = Math.max(...hit.map((r) => r.bottom)) + CLUSTER_GAP
    }
    return Math.max(0, Math.round(top - baseTop))
  }

  // A control's own chip counts as one obstacle: YouTube's card teaser is a
  // title with a close button, and the tab must not land on the title.
  function obstacleRect(control, video) {
    const r = control.getBoundingClientRect()
    const parent = control.parentElement
    if (!parent || composedContains(parent, video)) return r
    const p = parent.getBoundingClientRect()
    return p.width > r.width && p.width <= 480 && p.height <= r.height + 16 ? p : r
  }

  // Farther than this from the corner, a tab on the top edge no longer reads
  // as the video's corner button; it drops below the obstacle instead.
  const MAX_EDGE_SHIFT = 180

  // Where the tab goes relative to the top-right corner: the corner itself
  // when it is free; otherwise along the top edge directly left of the whole
  // group of controls sitting there (mute, captions), so it stays on the edge
  // in a familiar spot. When that is too far or would leave the picture, it
  // drops below the controls, onto the right edge.
  function cornerPlacement(left, baseTop, visLeft, maxTop, btn, video) {
    const y = baseTop + BTN_H / 2
    const rects = []
    const seen = new Set()
    const minX = Math.max(visLeft + EDGE_MARGIN, left - 360)
    for (let x = left + BTN_W / 2; x >= minX; x -= PROBE_STEP) {
      const control = controlAt(x, y, btn, video)
      if (control && !seen.has(control)) {
        seen.add(control)
        rects.push(obstacleRect(control, video))
      }
    }
    let slotLeft = left
    let hit = false
    for (let guard = 0; guard < 12; guard++) {
      const touching = rects.filter(
        (r) =>
          r.right > slotLeft - CLUSTER_GAP &&
          r.left < slotLeft + BTN_W + CLUSTER_GAP &&
          r.bottom > baseTop - CLUSTER_GAP &&
          r.top < baseTop + BTN_H + CLUSTER_GAP
      )
      if (!touching.length) break
      hit = true
      slotLeft = Math.min(...touching.map((r) => r.left)) - CLUSTER_GAP - BTN_W
    }
    if (!hit) return { dx: 0, dy: 0 }
    if (slotLeft >= visLeft + EDGE_MARGIN && left - slotLeft <= MAX_EDGE_SHIFT) {
      return { dx: Math.round(slotLeft - left), dy: 0 }
    }
    return { dx: 0, dy: clearOffset(left, baseTop, maxTop, btn, video) }
  }

  // Places the tab flush against the top-right corner of the visible
  // picture (below a fixed masthead when the player scrolled under it).
  // Returns false when there is no room for it, or when something the page
  // opened is covering that spot.
  function position(video, btn) {
    const rect = visibleRect(video)
    const visLeft = Math.max(rect.left, 0)
    const visRight = Math.min(rect.right, innerWidth)
    const left = visRight - BTN_W
    const headerBottom = fixedTopInset(left + BTN_W / 2, video)
    const visTop = Math.max(rect.top, headerBottom)
    const visBottom = Math.min(rect.bottom, innerHeight)
    if (visBottom - visTop < BTN_H + 2 * EDGE_MARGIN || visRight - visLeft < BTN_W + 2 * EDGE_MARGIN) return false

    const baseTop = visTop
    const maxTop = visBottom - BTN_H - EDGE_MARGIN

    const now = performance.now()
    const place = btn._snagPlace || (btn._snagPlace = { dx: 0, dy: 0, key: '', checkedAt: 0, radius: 0 })
    // Scrolling moves the whole player and the tab's spot beside its controls
    // with it, so only a resize, sliding under a fixed masthead or past the
    // window edge, or the timer triggers a new (expensive) probe.
    const key = [Math.round(rect.width), Math.round(rect.height), rect.top >= headerBottom, Math.round(visRight - rect.right)].join(',')
    if (key !== place.key || now - place.checkedAt > PLACEMENT_RECHECK_MS) {
      place.key = key
      place.checkedAt = now
      const spot = cornerPlacement(left, baseTop, visLeft, maxTop, btn, video)
      place.dx = spot.dx
      place.dy = spot.dy
      // Only a picture whose own top-right corner is on screen is rounded
      // there; under a masthead or at the window edge the tab stays square.
      const ownCorner = rect.top >= headerBottom && rect.right <= innerWidth
      place.radius = ownCorner ? cornerRadius(video, rect, 'right') : 0
    }
    const top = Math.min(baseTop + place.dy, maxTop)
    const x = left + place.dx
    const player = playerOf(video)
    const belongs = (node) => node === video || composedContains(player, node) || composedContains(node, video)
    const outer = place.dx === 0 && place.dy === 0 ? 'top-right' : null
    if (coveredSpot(x, top, BTN_W, BTN_H, video, belongs, outer)) return false

    btn.classList.toggle('snag-edge-top', place.dy === 0 && place.dx < 0)
    btn.classList.toggle('snag-edge-right', place.dy > 0)
    btn.style.setProperty('--snag-corner', place.radius + 'px')
    btn.style.left = x + 'px'
    btn.style.top = top + 'px'
    btn._snagRect = rect
    return true
  }

  // ---------- Corner toasts: one per running download ----------

  const TOAST_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: 'Segoe UI', system-ui, sans-serif; }
    .list { display: flex; flex-direction: column; gap: 8px; align-items: flex-end; scrollbar-width: none; }
    .card {
      width: 300px; display: flex; gap: 10px; align-items: center; padding: 9px 10px;
      background: linear-gradient(180deg, #191c23, #14161c); color: #eef0f3;
      border: 1px solid rgba(255,255,255,0.14); border-radius: 14px;
      box-shadow: 0 18px 44px -16px rgba(0,0,0,0.85);
      opacity: 0; transform: translateY(14px) scale(0.96);
      transition: opacity .25s ease, transform .32s cubic-bezier(.2,.9,.3,1.15);
    }
    .card.in { opacity: 1; transform: none; }
    .card.out { opacity: 0; transform: translateY(8px) scale(0.97); }
    .thumb { position: relative; width: 52px; height: 32px; border-radius: 7px; overflow: hidden; flex-shrink: 0; background: linear-gradient(135deg,#2c3446 0%,#1a2030 55%,#39303f 100%); }
    .thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .thumb .ok { position: absolute; inset: 0; display: grid; place-items: center; background: rgba(198,242,77,0.94); opacity: 0; transition: opacity .2s; }
    .card.done .thumb .ok { opacity: 1; }
    .ok svg { width: 20px; height: 20px; stroke: #17200a; fill: none; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 24; stroke-dashoffset: 24; }
    .card.done .ok svg { animation: snagCheck .45s .12s cubic-bezier(.3,.8,.3,1) forwards; }
    @keyframes snagCheck { to { stroke-dashoffset: 0; } }
    .body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .t { font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 11px; color: #a7adb7; white-space: nowrap; }
    .row span { overflow: hidden; text-overflow: ellipsis; }
    .row strong { color: #c6f24d; font-weight: 800; font-variant-numeric: tabular-nums; flex-shrink: 0; }
    .track { height: 5px; border-radius: 999px; background: #0f1116; border: 1px solid rgba(255,255,255,0.08); overflow: hidden; }
    .fill { height: 100%; width: 0; border-radius: inherit; background: linear-gradient(90deg,#aee235,#d5ff63); transition: width .35s ease; }
    .card.done .fill { width: 100% !important; }
    .card.err .fill { background: #ff6b5e; }
    .card.err .row { color: #ff9d94; white-space: normal; }
    .card.done .row strong { color: #eef0f3; }
    .card.notice { padding: 11px 13px; }
    .note { font-size: 11.5px; line-height: 1.4; color: #a7adb7; }
    .x { width: 24px; height: 24px; border: 0; background: none; color: #a7adb7; cursor: pointer; border-radius: 7px; font-size: 13px; flex-shrink: 0; }
    .x:hover { background: rgba(255,255,255,0.08); color: #fff; }
    @media (prefers-reduced-motion: reduce) { .card, .fill, .ok, .ok svg { transition: none !important; animation-duration: 0.001ms !important; } }
  `
  const CHECK = '<svg viewBox="0 0 24 24"><path d="m5 12 5 5L20 6"/></svg>'

  let toastList = null
  let toastHost = null
  const toasts = new Map() // jobId -> { card, timer, done }
  // Where the card stack sits, in page pixels from the window's bottom-right.
  let toastOffset = { right: 16, bottom: 16 }

  function ensureToastList() {
    if (toastList && toastList.isConnected) return toastList
    const host = el('div', 'snag-toast-host')
    host.dataset.snagPanel = 'true'
    host.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:none;transition:right .25s ease,bottom .25s ease;'
    const shadow = host.attachShadow({ mode: 'closed' })
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(TOAST_CSS)
    shadow.adoptedStyleSheets = [sheet]
    toastList = el('div', 'list')
    toastList.style.pointerEvents = 'auto'
    // Scaled inside the host, so the host's offsets stay in page pixels.
    toastList.style.zoom = String(uiScale())
    shadow.appendChild(toastList)
    document.documentElement.appendChild(host)
    toastHost = host
    toastOffset = { right: 16, bottom: 16 }
    placeToasts()
    return toastList
  }

  // Fixed widgets in the bottom-right corner (YouTube's miniplayer, chat
  // bubbles, a cookie bar) that the cards would cover there.
  function cornerWidgets(width, height) {
    const found = new Set()
    for (const fx of [0.15, 0.85]) {
      for (const fy of [0.3, 0.85]) {
        const x = innerWidth - 16 - width * (1 - fx)
        const y = innerHeight - 16 - height * (1 - fy)
        let stack = []
        try {
          stack = document.elementsFromPoint(x, y)
        } catch {
          /* point off screen */
        }
        const node = stack.find((n) => !(n.dataset && n.dataset.snagPanel) && !(n.classList && n.classList.contains('snag-dl-btn')))
        for (let n = node, i = 0; n && n !== document.body && n !== document.documentElement && i < 12; n = composedParent(n), i++) {
          if (getComputedStyle(n).position !== 'fixed') continue
          const r = n.getBoundingClientRect()
          // A fixed layer filling most of the window is a page wrapper or a
          // modal, not a corner widget.
          if (r.width < innerWidth * 0.6 || r.height < innerHeight * 0.6) found.add(n)
          break
        }
      }
    }
    return [...found].map((n) => n.getBoundingClientRect())
  }

  // The cards leave such widgets their corner: they stack above them, or
  // beside them when there is no room above.
  function placeToasts() {
    if (!toastHost || !toastHost.isConnected || !toastList) return
    const scale = uiScale()
    // Every video of a long post at once: the cards scroll instead of running
    // off the top of the window.
    const room = (innerHeight - 32) / scale
    const many = toastList.scrollHeight > room
    toastList.style.maxHeight = many ? room + 'px' : ''
    toastList.style.overflowY = many ? 'auto' : ''
    const box = toastList.getBoundingClientRect()
    const width = Math.max(box.width, 300 * scale)
    const height = Math.max(box.height, 56 * scale)
    let right = 16
    let bottom = 16
    const widgets = cornerWidgets(width, height)
    if (widgets.length) {
      const top = Math.min(...widgets.map((r) => r.top))
      const left = Math.min(...widgets.map((r) => r.left))
      if (top - height - 12 >= 60) bottom = Math.round(innerHeight - top + 12)
      else if (left - width - 12 >= 16) right = Math.round(innerWidth - left + 12)
    }
    if (right !== toastOffset.right || bottom !== toastOffset.bottom) {
      toastOffset = { right, bottom }
      toastHost.style.right = right + 'px'
      toastHost.style.bottom = bottom + 'px'
    }
  }
  addEventListener('resize', () => placeToasts(), { passive: true })

  // A short message card in the same corner as the download toasts.
  function showNotice(title, detail) {
    const card = el('div', 'card notice')
    const body = el('div', 'body')
    body.appendChild(el('div', 't', title))
    body.appendChild(el('div', 'note', detail))
    card.appendChild(body)
    ensureToastList().appendChild(card)
    placeToasts()
    requestAnimationFrame(() => card.classList.add('in'))
    setTimeout(() => {
      card.classList.add('out')
      setTimeout(() => card.remove(), 320)
    }, 5500)
  }

  // A copy of the panel's thumbnail arcs down into the corner where the
  // toast is about to appear — the download visibly leaves the page.
  function flyToCorner(fromEl, done) {
    const noMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    const from = fromEl && fromEl.isConnected ? fromEl.getBoundingClientRect() : null
    if (noMotion || !from || from.width < 4) {
      done()
      return
    }
    const ghost = el('div')
    ghost.dataset.snagPanel = 'true'
    ghost.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;overflow:hidden;border-radius:8px;' +
      'background:linear-gradient(150deg,#c6f24d,#a9e02f);box-shadow:0 12px 30px -10px rgba(0,0,0,.7);' +
      `left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px;`
    const img = fromEl.querySelector('img')
    if (img && img.currentSrc) {
      const copy = document.createElement('img')
      copy.src = img.currentSrc
      copy.referrerPolicy = 'no-referrer'
      copy.style.cssText = 'display:block;width:100%;height:100%;object-fit:cover;'
      ghost.appendChild(copy)
    }
    document.documentElement.appendChild(ghost)
    const scale = uiScale()
    const toX = innerWidth - toastOffset.right - (300 - 10) * scale
    const toY = innerHeight - toastOffset.bottom - (50 - 9) * scale
    const dx = toX - from.left
    const dy = toY - from.top
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      ghost.remove()
      done()
    }
    try {
      const anim = ghost.animate(
        [
          { transform: 'translate(0,0) scale(1)', opacity: 1, offset: 0 },
          { transform: `translate(${dx * 0.5}px, ${dy * 0.18}px) scale(0.8)`, opacity: 1, offset: 0.42, easing: 'cubic-bezier(.2,.9,.4,1)' },
          { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0.25, offset: 1 }
        ],
        { duration: 640, easing: 'cubic-bezier(.4,.6,.3,1)', fill: 'forwards' }
      )
      anim.onfinish = finish
      anim.oncancel = finish
    } catch {
      finish()
    }
    setTimeout(finish, 900)
  }

  function trackDownload(jobId, meta, fromEl) {
    const list = ensureToastList()
    const card = el('div', 'card')
    const thumb = el('span', 'thumb')
    if (meta.thumbnail) {
      const img = document.createElement('img')
      img.alt = ''
      img.referrerPolicy = 'no-referrer'
      img.addEventListener('error', () => img.remove())
      img.src = meta.thumbnail
      thumb.appendChild(img)
    }
    const ok = el('span', 'ok')
    ok.innerHTML = CHECK
    thumb.appendChild(ok)
    const body = el('div', 'body')
    const title = el('div', 't', meta.title || 'Download')
    title.title = meta.title || ''
    const row = el('div', 'row')
    const status = el('span', null, 'Starting…')
    const pct = el('strong', 'num', '')
    row.append(status, pct)
    // Snag reports the total size once the first bytes arrive, and the real
    // size on disk when the file is finished.
    let sizeText = ''
    const track = el('div', 'track')
    const fill = el('div', 'fill')
    track.appendChild(fill)
    const detail = el('div', 'row')
    const speed = el('span', 'num', meta.label || '')
    const eta = el('span', 'num', '')
    detail.append(speed, eta)
    body.append(title, row, track, detail)
    const x = el('button', 'x', '✕')
    x.type = 'button'
    x.title = 'Cancel download'
    x.setAttribute('aria-label', 'Cancel download')
    card.append(thumb, body, x)
    list.appendChild(card)
    placeToasts()

    const entry = { card, timer: null, settled: false }
    toasts.set(jobId, entry)

    const remove = () => {
      if (entry.timer) clearTimeout(entry.timer)
      toasts.delete(jobId)
      card.classList.add('out')
      card.classList.remove('in')
      setTimeout(() => card.remove(), 300)
    }
    x.addEventListener('click', () => {
      if (!entry.settled) void sendMessage({ type: 'snag:cancel', jobId })
      remove()
    })

    const settle = (state, message) => {
      entry.settled = true
      card.classList.add(state)
      x.title = 'Dismiss'
      x.setAttribute('aria-label', 'Dismiss')
      if (state === 'done') {
        status.textContent = 'Saved to your folder'
        pct.textContent = '✓'
        speed.textContent = sizeText || meta.label || ''
        eta.textContent = ''
        entry.timer = setTimeout(remove, 4200)
      } else {
        status.textContent = message || 'The download stopped.'
        pct.textContent = ''
        speed.textContent = ''
        eta.textContent = ''
      }
    }

    // A reply lost to a busy moment or a restarting worker is no reason to
    // give up on a running download; only a run of them is.
    let misses = 0
    const poll = async () => {
      if (!toasts.has(jobId) || entry.settled) return
      const res = await sendMessage({ type: 'snag:job', jobId })
      if (!toasts.has(jobId) || entry.settled) return
      const job = res.ok && res.data && res.data.job
      if (job && job.sizeLabel) sizeText = job.sizeLabel
      if (!job) {
        const transient = ['not-running', 'interrupted', 'timeout'].includes(res.error)
        if (transient && ++misses < 4) {
          entry.timer = setTimeout(poll, 1200)
          return
        }
        settle('err', res.error === 'not-running' ? 'Snag closed — check its queue.' : (res.data && res.data.error) || 'Lost track of this download.')
        return
      }
      misses = 0
      if (job.status === 'completed') {
        settle('done')
        return
      }
      if (job.status === 'error' || job.status === 'canceled') {
        settle('err', job.status === 'canceled' ? 'Canceled.' : job.errorMessage || 'The download failed.')
        return
      }
      const percent = Math.max(0, Math.min(100, Number(job.progress) || 0))
      status.textContent =
        job.status === 'queued' ? 'Waiting…'
          : job.status === 'paused' ? 'Paused'
            : job.status === 'processing' ? (job.phase || 'Finishing') + '…'
              : 'Downloading'
      pct.textContent = Math.round(percent) + '%'
      fill.style.width = percent + '%'
      // While bytes are moving the total rides on the status line, which
      // leaves the speed a line of its own; the longer post-processing phases
      // keep that line to themselves and show the size below instead.
      const moving = job.status === 'downloading'
      if (sizeText && moving) status.textContent += ' · ' + sizeText
      speed.textContent = job.speed || (moving ? '' : sizeText) || meta.label || ''
      eta.textContent = job.eta ? 'ETA ' + job.eta : ''
      placeToasts()
      entry.timer = setTimeout(poll, 600)
    }

    flyToCorner(fromEl, () => {
      requestAnimationFrame(() => card.classList.add('in'))
      void poll()
    })
  }

  // ---------- Thumbnail hover button (YouTube grids, sidebars, search) ----------

  const THUMB_LINK_SELECTOR = 'a[href*="/watch?v="], a[href*="/shorts/"]'
  const THUMB_W = 40
  const THUMB_H = 32
  let thumbBtn = null
  let thumbLink = null
  let thumbHideTimer = null
  let thumbPrefetchTimer = null

  // YouTube watch/shorts links: on youtube.com any relative link counts;
  // elsewhere only absolute links into youtube.com (embedded thumbnails).
  function watchUrlFrom(href) {
    try {
      const parsed = new URL(href, location.origin)
      if (!IS_YT && !/(^|.)(youtube.com|youtu.be)$/i.test(parsed.hostname)) return null
      const id = parsed.searchParams.get('v')
      if (id && /^[\w-]{6,}$/.test(id)) return { id, url: `https://www.youtube.com/watch?v=${id}` }
      const short = parsed.pathname.match(/^\/shorts\/([\w-]{6,})/)
      if (short) return { id: short[1], url: `https://www.youtube.com/shorts/${short[1]}` }
    } catch {
      /* not a video link */
    }
    return null
  }

  // The picture link of a video card: big enough, carries an image, and is
  // not the player itself.
  function thumbnailLink(node) {
    if (!node || !node.closest) return null
    const link = node.closest(THUMB_LINK_SELECTOR)
    if (!link || !watchUrlFrom(link.href)) return null
    if (!link.querySelector('img, yt-image, yt-img-shadow, yt-thumbnail-view-model')) return null
    if (link.querySelector('video') || link.closest('ytd-video-preview, .html5-video-player')) return null
    const r = link.getBoundingClientRect()
    if (r.width < 110 || r.height < 60) return null
    return link
  }

  function thumbMeta(link) {
    const target = watchUrlFrom(link.href)
    const card = link.closest(
      'ytd-rich-item-renderer, ytd-compact-video-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-playlist-panel-video-renderer, yt-lockup-view-model, ytm-shorts-lockup-view-model, ytd-reel-item-renderer'
    )
    const titleEl = card && card.querySelector('#video-title, .yt-lockup-metadata-view-model__title, h3, [title]')
    const title = (
      (titleEl && (titleEl.getAttribute('title') || titleEl.textContent)) ||
      link.getAttribute('aria-label') ||
      link.getAttribute('title') ||
      ''
    ).replace(/\s+/g, ' ').trim()
    return { url: target.url, title, thumbnail: `https://i.ytimg.com/vi/${target.id}/hqdefault.jpg` }
  }

  // Rounding of the thumbnail picture, which sits inside the link.
  function thumbRadius(link) {
    if (link._snagRadius != null) return link._snagRadius
    const nodes = [link, ...link.querySelectorAll('yt-thumbnail-view-model, yt-image, img')].slice(0, 6)
    let radius = 0
    for (const node of nodes) {
      const value = parseFloat(getComputedStyle(node).borderTopLeftRadius)
      if (value > 0) {
        radius = Math.min(value, 16)
        break
      }
    }
    link._snagRadius = radius
    return radius
  }

  // Flush in the thumbnail's top-left corner, below a fixed masthead; hidden
  // while one of the page's menus or dialogs covers that corner.
  function placeThumbButton() {
    if (!thumbBtn || !thumbLink) return false
    if (!thumbLink.isConnected) return false
    const r = thumbLink.getBoundingClientRect()
    if (r.width < 110 || r.height < 60 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false
    const top = Math.max(r.top, fixedTopInset(r.left + THUMB_W / 2, null))
    if (top + THUMB_H > r.bottom - 4) return false
    if (coveredSpot(r.left, top, THUMB_W, THUMB_H, thumbLink, () => true, 'top-left')) return false
    thumbBtn.style.setProperty('--snag-corner', (top === r.top ? thumbRadius(thumbLink) : 0) + 'px')
    thumbBtn.style.left = r.left + 'px'
    thumbBtn.style.top = top + 'px'
    return true
  }

  function hideThumbButton() {
    if (thumbHideTimer) clearTimeout(thumbHideTimer)
    thumbHideTimer = null
    if (panel && thumbBtn && panel.anchor === thumbBtn) return
    thumbLink = null
    if (thumbBtn) thumbBtn.style.display = 'none'
  }

  function showThumbButton(link) {
    if (thumbBtn && !thumbBtn.isConnected) document.documentElement.appendChild(thumbBtn)
    if (!thumbBtn) {
      thumbBtn = makeButton(null)
      thumbBtn.classList.add('snag-thumb-btn')
      thumbBtn.addEventListener('pointerenter', () => {
        if (thumbHideTimer) clearTimeout(thumbHideTimer)
        thumbHideTimer = null
      })
      thumbBtn.addEventListener('pointerleave', () => {
        thumbHideTimer = setTimeout(hideThumbButton, 260)
      })
      document.documentElement.appendChild(thumbBtn)
    }
    thumbLink = link
    thumbBtn._snagTarget = thumbMeta(link)
    thumbBtn.style.display = placeThumbButton() ? 'block' : 'none'
    // Resting on a card for a moment is a strong hint: start reading the
    // video now so the panel is ready when the button gets clicked.
    clearTimeout(thumbPrefetchTimer)
    const url = thumbBtn._snagTarget.url
    thumbPrefetchTimer = setTimeout(() => {
      thumbPrefetchTimer = null
      if (thumbLink === link && !analysisByUrl.has(url) && Date.now() >= prefetchPausedUntil) void requestAnalysis(url)
    }, 600)
  }

  // Called from refresh(): follow scrolling.
  function updateThumbButton() {
    if (!thumbBtn || !thumbLink || thumbBtn.style.display === 'none') return
    if (!placeThumbButton()) hideThumbButton()
  }

  // True while the thumbnail button is showing over the same spot as this
  // video (YouTube's hover preview): that button stays, this video gets none.
  function coveredByThumbButton(video) {
    if (!thumbBtn || !thumbLink || thumbBtn.style.display === 'none' || !thumbLink.isConnected) return false
    const r = thumbLink.getBoundingClientRect()
    const v = video.getBoundingClientRect()
    return v.left < r.right && v.right > r.left && v.top < r.bottom && v.bottom > r.top
  }

  function pointerInsideThumb(e) {
    if (!thumbLink || !thumbLink.isConnected) return false
    const r = thumbLink.getBoundingClientRect()
    return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom
  }

  document.addEventListener(
    'pointerover',
    (e) => {
      if (disabled || !e.isTrusted) return
      const node = e.target
      if (node === thumbBtn || (node.classList && node.classList.contains('snag-dl-btn'))) return
      const link = thumbnailLink(node)
      if (link) {
        if (thumbHideTimer) clearTimeout(thumbHideTimer)
        thumbHideTimer = null
        if (link !== thumbLink) showThumbButton(link)
      } else if (thumbLink && !thumbHideTimer) {
        // The hover preview is a separate element drawn over the card; the
        // pointer is still on the card as long as it is inside its box.
        if (pointerInsideThumb(e)) return
        thumbHideTimer = setTimeout(hideThumbButton, 260)
      }
    },
    true
  )

  let lastHref = location.href

  function refresh() {
    // SPA navigation (YouTube etc.): the dialog belongs to the previous video.
    if (location.href !== lastHref) {
      lastHref = location.href
      closePanel(true)
    }
    // Belt and braces for the scroll listener: a panel that has left the
    // screen (smooth scrolling, programmatic jumps) folds away on the heartbeat.
    if (panel && panelScrolledAway(panel.host)) closePanel()
    const videos = collectVideos()
    const currentVideos = new Set(videos)
    const seen = new Set()
    for (const video of videos) {
      seen.add(video)
      let btn = buttons.get(video)
      // Pages that re-render the whole document (React hydration) drop
      // unknown children of <html>; put the button back.
      if (btn && !btn.isConnected) document.documentElement.appendChild(btn)
      if (eligible(video) && !coveredByThumbButton(video) && resolveTargetUrl(video)) {
        if (!btn) {
          // YouTube and other SPA players frequently replace the <video>
          // element while keeping the same visible player. Reuse the existing
          // overlay so it cannot disappear between pointer-down and click.
          const orphan = [...buttons.entries()].find(([oldVideo]) => !currentVideos.has(oldVideo))
          if (orphan) {
            const [oldVideo, oldButton] = orphan
            buttons.delete(oldVideo)
            btn = oldButton
            btn._snagVideo = video
          } else {
            btn = makeButton(video)
            document.documentElement.appendChild(btn)
          }
          buttons.set(video, btn)
        }
        // While a page is still laying itself out the player jumps around;
        // show the button only once its box has held still for a moment.
        if (!btn._snagSettled) {
          const rect = video.getBoundingClientRect()
          const sig = [rect.left, rect.top, rect.width, rect.height].map(Math.round).join(',')
          const now = performance.now()
          if (btn._snagSig !== sig) {
            btn._snagSig = sig
            btn._snagSigAt = now
          }
          if (now - btn._snagSigAt < 180) {
            btn.style.display = 'none'
            setTimeout(schedule, 200)
            continue
          }
          btn._snagSettled = true
        }
        if (position(video, btn)) {
          btn.style.display = 'block'
          prefetchAnalysis(video)
        } else {
          btn.style.display = 'none'
        }
      } else if (btn) {
        btn.style.display = 'none'
      }
    }
    updateThumbButton()

    // Videos that left the DOM (SPA navigation) take their buttons with them.
    // An open panel stays where it is; it belongs to the video it was opened for.
    for (const [video, btn] of buttons) {
      if (!seen.has(video)) {
        if (panel && panel.returnFocus === btn) {
          const replacement = [...buttons.values()].find((candidate) => candidate !== btn && candidate.isConnected && candidate.style.display !== 'none')
          if (replacement) panel.returnFocus = replacement
        }
        btn.remove()
        buttons.delete(video)
      }
    }
  }

  let scheduled = false
  const liveVideos = document.getElementsByTagName('video')
  function schedule() {
    if (scheduled || disabled || document.visibilityState !== 'visible') return
    // Frames without any video (live chat, ads, widgets) have nothing to
    // place; skip the work their constant DOM changes would trigger.
    if (!liveVideos.length && !videoRoots.size && !buttons.size && !thumbBtn && !panel) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      if (!disabled && document.visibilityState === 'visible') refresh()
    })
  }

  // Brighter while the pointer is over the video a button belongs to.
  let nearFrame = 0
  addEventListener(
    'pointermove',
    (e) => {
      if (nearFrame || !buttons.size) return
      const x = e.clientX
      const y = e.clientY
      nearFrame = requestAnimationFrame(() => {
        nearFrame = 0
        for (const btn of buttons.values()) {
          const r = btn._snagRect
          const near = !!r && btn.style.display !== 'none' && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
          btn.classList.toggle('snag-near', near)
        }
      })
    },
    { passive: true, capture: true }
  )
  document.documentElement.addEventListener('mouseleave', () => {
    for (const btn of buttons.values()) btn.classList.remove('snag-near')
  })

  const pageObserver = new MutationObserver((records) => {
    if (!shadowDirty && addsElements(records)) shadowDirty = true
    schedule()
  })
  let heartbeat = null
  function syncDiscovery() {
    if (disabled || document.visibilityState !== 'visible') {
      clearInterval(heartbeat)
      heartbeat = null
      clearTimeout(prefetchTimer)
      prefetchTimer = prefetchUrl = null
      clearTimeout(thumbPrefetchTimer)
      thumbPrefetchTimer = null
      pageObserver.disconnect()
      rootObserver.disconnect()
      watchedRoots = new WeakSet()
      videoRoots.clear()
      shadowScanAt = -Infinity
      return
    }
    if (heartbeat !== null) return
    pageObserver.observe(document.documentElement, { childList: true, subtree: true })
    maybeScanShadowRoots()
    schedule()
    // Catch layout shifts without DOM mutations and late shadow roots.
    heartbeat = setInterval(() => {
      maybeScanShadowRoots()
      if (buttons.size || liveVideos.length || videoRoots.size) schedule()
    }, 800)
  }

  function applySites(sites) {
    disabled = isDisabledHere(sites)
    if (disabled) {
      closePanel(true)
      hideThumbButton()
      for (const btn of buttons.values()) btn.remove()
      buttons.clear()
    }
    syncDiscovery()
  }

  let preferenceChanged = false
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.disabledSites) {
      preferenceChanged = true
      const was = disabled
      applySites(changes.disabledSites.newValue)
      // The switch lives in the right-click menu; say what just happened so
      // a stray click cannot make the button vanish without a trace.
      if (was !== disabled && window === window.top && document.visibilityState === 'visible') {
        showNotice(
          disabled ? 'Snag button hidden on this site' : 'Snag button is back on this site',
          disabled
            ? 'To bring it back, right-click the page, open Snag for Chrome and tick “Show the Snag button on this site”.'
            : 'Right-click the page and open Snag for Chrome to hide it here again.'
        )
      }
    }
  })

  addEventListener('scroll', schedule, { passive: true, capture: true })
  addEventListener('resize', schedule, { passive: true })
  document.addEventListener('fullscreenchange', schedule)
  document.addEventListener('visibilitychange', syncDiscovery)

  // A menu change can arrive while the initial storage read is in flight.
  chrome.storage.local.get('disabledSites').catch(() => ({})).then(({ disabledSites = [] }) => {
    if (!preferenceChanged) applySites(disabledSites)
  })
})()
