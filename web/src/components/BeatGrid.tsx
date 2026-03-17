import { useMemo, useState, useEffect, memo } from 'react'
import type { HotCue } from '../types'

interface BeatGridProps {
  duration: number
  bpm: number
  anchorSec: number
  hotCues: HotCue[]
  playheadSec?: number
  playheadBSec?: number
  beginHotcue?: number
  endHotcue?: number
  onSeek?: (sec: number) => void
  /** total bars visible (default 4 = one page) */
  viewBars?: number
  /** fallback center when not playing */
  centerSec?: number
}

const CUE_COLORS: Record<string, string> = {
  HotCue: '#f59e0b',
  Loop: '#10b981',
  Intro: '#60a5fa',
  Outro: '#f472b6',
  MainCue: '#a78bfa',
}

/** snap sec to the nearest beat */
function snapToBeat(
  sec: number,
  anchorSec: number,
  beatInterval: number,
): number {
  return anchorSec + Math.round((sec - anchorSec) / beatInterval) * beatInterval
}

export const BeatGrid = memo(function BeatGrid({
  duration,
  bpm,
  anchorSec,
  hotCues,
  playheadSec,
  beginHotcue,
  endHotcue,
  onSeek,
  viewBars = 4,
  centerSec,
}: BeatGridProps) {
  const beatInterval = bpm > 0 ? 60.0 / bpm : 1
  const beatsPerPage = viewBars * 4

  // Coarse beat index — only triggers re-render at beat boundaries
  const [beatIdx, setBeatIdx] = useState<number | null>(null)
  useEffect(() => {
    if (bpm <= 0) return
    const idx =
      playheadSec != null
        ? Math.floor((playheadSec - anchorSec) / beatInterval)
        : null
    setBeatIdx((prev) => (prev === idx ? prev : idx))
  }, [playheadSec, anchorSec, beatInterval, bpm])

  const { pageStart, pageBeatIdx, posLabel } = useMemo(() => {
    if (bpm <= 0 || duration <= 0) {
      return { pageStart: anchorSec, pageBeatIdx: null, posLabel: null }
    }
    const effectiveRef =
      beatIdx != null
        ? anchorSec + beatIdx * beatInterval
        : (centerSec ?? anchorSec)
    const page = Math.floor(
      (effectiveRef - anchorSec) / beatInterval / beatsPerPage,
    )
    const pageStart = anchorSec + page * beatsPerPage * beatInterval
    const pageBeatIdx = beatIdx != null ? beatIdx - page * beatsPerPage : null
    const absBar = beatIdx != null ? Math.floor(beatIdx / 4) + 1 : null
    const beatInBar = beatIdx != null ? (((beatIdx % 4) + 4) % 4) + 1 : null
    return {
      pageStart,
      pageBeatIdx,
      posLabel: absBar != null ? `${absBar}.${beatInBar}` : null,
    }
  }, [beatIdx, anchorSec, beatInterval, beatsPerPage, centerSec, bpm, duration])

  // HotCues visible on the current page
  const visibleCues = useMemo(() => {
    if (bpm <= 0 || duration <= 0) return []
    const pageEnd = pageStart + beatsPerPage * beatInterval
    return hotCues
      .filter(
        (c) =>
          c.position_sec >= 0 &&
          c.position_sec <= duration &&
          c.position_sec >= pageStart - beatInterval &&
          c.position_sec < pageEnd + beatInterval,
      )
      .map((c) => ({
        ...c,
        pct:
          ((c.position_sec - pageStart) / (beatsPerPage * beatInterval)) * 100,
      }))
  }, [hotCues, pageStart, beatsPerPage, beatInterval, bpm, duration])

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || duration <= 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const rawSec =
      pageStart +
      ((e.clientX - rect.left) / rect.width) * beatsPerPage * beatInterval
    onSeek(
      snapToBeat(
        Math.max(0, Math.min(duration, rawSec)),
        anchorSec,
        beatInterval,
      ),
    )
  }

  if (duration <= 0 || bpm <= 0) {
    return <div className='w-full h-full bg-gray-100 rounded' />
  }

  return (
    <div
      className='relative w-full h-full flex rounded overflow-hidden cursor-pointer select-none'
      onClick={handleClick}
      title='クリック: 拍スナップシーク'
    >
      {/* Beat cells */}
      {Array.from({ length: beatsPerPage }, (_, b) => {
        const isBar = b % 4 === 0
        const absBarNum =
          Math.round(
            (pageStart + b * beatInterval - anchorSec) / (beatInterval * 4),
          ) + 1
        const isPlayed = pageBeatIdx != null && b < pageBeatIdx
        const isCurrent = pageBeatIdx != null && b === pageBeatIdx
        return (
          <div
            key={b}
            className='relative h-full flex-1 flex flex-col justify-end'
            style={{
              backgroundColor: isCurrent
                ? '#fed7aa'
                : isPlayed
                  ? '#fef9c3'
                  : isBar
                    ? '#f1f5f9'
                    : '#f9fafb',
              borderLeft: isBar ? '1px solid #cbd5e1' : '1px solid #e5e7eb',
            }}
          >
            {isBar && (
              <span className='text-[8px] font-mono text-gray-400 leading-none pb-0.5 pl-0.5 pointer-events-none'>
                {absBarNum}
              </span>
            )}
          </div>
        )
      })}

      {/* Right edge */}
      <div className='absolute right-0 top-0 bottom-0 w-px bg-gray-300' />

      {/* HotCue markers */}
      {visibleCues.map((cue) => {
        if (cue.pct < -2 || cue.pct > 102) return null
        const isBegin = cue.hotcue === beginHotcue
        const isEnd = cue.hotcue === endHotcue
        const color = isBegin
          ? '#60a5fa'
          : isEnd
            ? '#ef4444'
            : (CUE_COLORS[cue.cue_type] ?? '#8b5cf6')
        return (
          <div
            key={cue.hotcue}
            className='absolute top-0 bottom-0 pointer-events-none'
            style={{ left: `${cue.pct}%` }}
          >
            <div
              style={{
                width: 0,
                height: 0,
                borderLeft: '5px solid transparent',
                borderRight: '5px solid transparent',
                borderTop: `9px solid ${color}`,
                marginLeft: -5,
              }}
            />
            <div
              style={{
                width: 1,
                height: '100%',
                backgroundColor: color + '88',
                marginLeft: -0.5,
              }}
            />
            <span
              style={{
                position: 'absolute',
                top: 10,
                left: 3,
                color,
                fontSize: 8,
                fontWeight: 'bold',
                fontFamily: 'monospace',
                whiteSpace: 'nowrap',
              }}
            >
              H{cue.hotcue}
            </span>
          </div>
        )
      })}

      {/* Position label top-right */}
      {posLabel && (
        <div className='absolute top-0 right-0 text-[11px] font-bold font-mono text-gray-700 bg-white/80 px-1 leading-4 pointer-events-none'>
          {posLabel}
        </div>
      )}
    </div>
  )
})
