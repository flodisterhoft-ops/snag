import { useLayoutEffect, useRef, useState } from 'react'
import type { MediaInfo, Settings } from '@shared/types'
import { formatDuration } from '../lib/format'
import { FormatSelection, selectionFor } from './FormatPicker'
import { Icon } from './ui'

/** What a link holds: one video, or a post with several to choose from. */
export function usePost() {
  const [post, setPost] = useState<MediaInfo | null>(null)
  const [index, setIndex] = useState(0)
  const [all, setAll] = useState(false)
  const info = post?.items?.[index] ?? post

  return {
    // The video the options on screen are for.
    info,
    all,
    open(next: MediaInfo | null): void {
      setPost(next)
      setIndex(Math.max(0, next?.items?.findIndex((video) => video.id === next.id) ?? 0))
      setAll(false)
    },
    /** What the Download button saves: the video on screen, or every one the same way. */
    downloads(selection: FormatSelection | null, settings: Settings | null): [MediaInfo, FormatSelection][] {
      if (!info || !selection?.valid || !settings) return []
      const videos = all ? (post?.items ?? []) : [info]
      return videos
        .map((v): [MediaInfo, FormatSelection] => [v, v === info ? selection : selectionFor(v, selection, settings)])
        .filter(([, choice]) => choice.valid)
    },
    /** The picker's props; null for a single video. */
    strip: post?.items && {
      items: post.items,
      more: !!post.moreItems,
      index,
      all,
      onPick: (choice: number | 'all'): void => {
        setAll(choice === 'all')
        if (choice !== 'all') setIndex(choice)
      }
    }
  }
}

export type VideoStripProps = NonNullable<ReturnType<typeof usePost>['strip']>

export function VideoStrip({ items, more, index, all, onPick }: VideoStripProps): JSX.Element {
  const strip = useRef<HTMLDivElement>(null)
  // A long post opens with the chosen video in view.
  useLayoutEffect(() => {
    const chosen = strip.current?.querySelectorAll<HTMLElement>('.strip-video')[index]
    if (strip.current && chosen) strip.current.scrollTop = chosen.offsetTop - 53
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  return (
    <div className="video-strip" role="group" aria-label="Videos" ref={strip}>
      <button className={`strip-all ${all ? 'on' : ''}`} aria-pressed={all} onClick={() => onPick('all')}>
        {more ? 'First' : 'All'} {items.length}
      </button>
      {items.map((video, i) => {
        const on = all || i === index
        const duration = formatDuration(video.durationSeconds)
        return (
          <button
            key={i}
            className={`strip-video ${on ? 'on' : ''}`}
            aria-pressed={on}
            aria-label={video.title}
            title={video.title}
            onClick={() => onPick(i)}
          >
            {video.thumbnail ? (
              <img src={video.thumbnail} alt="" referrerPolicy="no-referrer" />
            ) : (
              <Icon name="video" size={18} />
            )}
            {duration && <span className="media-duration">{duration}</span>}
          </button>
        )
      })}
    </div>
  )
}
