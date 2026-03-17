import { useState, useEffect, useMemo, useRef, useCallback, memo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchLibrary, fetchPlaylistTracks } from '../api'
import type { Track } from '../types'
import { useStore } from '../store'
import { useDeckAudio } from '../hooks/useAudio'

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

type SortKey =
  | 'position'
  | 'title'
  | 'artist'
  | 'bpm'
  | 'bpmDelta'
  | 'duration'
  | 'hot_cues'
type SortDir = 'asc' | 'desc'
type Row = Track & { bpmDelta: number; position: number }

function sortRows(rows: Row[], key: SortKey, dir: SortDir): Row[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    let av: number | string
    let bv: number | string
    if (key === 'bpmDelta') {
      av = Math.abs(a.bpmDelta)
      bv = Math.abs(b.bpmDelta)
    } else if (key === 'hot_cues') {
      av = a.hot_cues.length
      bv = b.hot_cues.length
    } else if (key === 'title' || key === 'artist') {
      av = (a[key] ?? '').toLowerCase()
      bv = (b[key] ?? '').toLowerCase()
    } else {
      av = a[key] as number
      bv = b[key] as number
    }
    if (av < bv) return -1 * sign
    if (av > bv) return 1 * sign
    return 0
  })
}

// ---------------------------------------------------------------------------
// usePlaybackSlot — encapsulates state for one simultaneous playback slot
// ---------------------------------------------------------------------------
function usePlaybackSlot() {
  const [location, setLocation] = useState<string | undefined>()
  const [track, setTrack] = useState<Track | null>(null)
  const trackRef = useRef<Track | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [sec, setSec] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1.0)
  const [gain, setGainState] = useState(0.5)
  const gainRef = useRef(0.5)
  const playbackRateRef = useRef(1.0)
  const rafRef = useRef<number | null>(null)
  const beatIntervalRef = useRef(1)
  const prevBeatIdxRef = useRef<number | null>(null)
  const loopStartRef = useRef<number | null>(null)
  const loopEndRef = useRef<number | null>(null)
  const [loop, setLoopState] = useState<{ start: number; end: number } | null>(
    null,
  )
  const nudgeOffsetRef = useRef(0)
  const [nudgeOffset, setNudgeOffset] = useState(0) // cumulative nudge in seconds
  const [eqKill, setEqKill] = useState({ low: false, mid: false, high: false })
  const pendingPlayRef = useRef<{
    sec: number
    track: Track
    playbackRate: number
  } | null>(null)
  // Deferred play — used when waiting for the other deck's next bar boundary
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isPending, setIsPending] = useState(false)
  // Synchronous occupation flag — set immediately in play/schedulePlay, cleared in stop.
  // Avoids the React state-update lag when checking slot availability in rapid succession.
  const isOccupiedRef = useRef(false)

  useEffect(() => {
    trackRef.current = track
  }, [track])

  const audio = useDeckAudio(location)

  // After location changes, execute pending play
  useEffect(() => {
    const pending = pendingPlayRef.current
    if (!pending || !location) return
    pendingPlayRef.current = null
    beatIntervalRef.current =
      pending.track.bpm > 0 ? 60.0 / pending.track.bpm : 1
    prevBeatIdxRef.current = null
    playbackRateRef.current = pending.playbackRate
    audio.play(pending.sec, pending.playbackRate, gainRef.current)
    setSec(pending.sec)
    setPlaybackRate(pending.playbackRate)
    nudgeOffsetRef.current = 0
    setNudgeOffset(0)
    setIsPlaying(true)
  }, [location]) // eslint-disable-line react-hooks/exhaustive-deps

  // RAF — throttled to beat boundaries
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      return
    }
    const tick = () => {
      const t = audio.currentTimeSec()
      // Loop: seek back to loop start every frame when past loop end
      if (
        loopEndRef.current !== null &&
        loopStartRef.current !== null &&
        t >= loopEndRef.current
      ) {
        audio.seekTo(loopStartRef.current)
        // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
        audio.setPlaybackRate(playbackRateRef.current)
        rafRef.current = requestAnimationFrame(tick)
        return
      }
      const bi = beatIntervalRef.current
      const anchor = trackRef.current?.hot_cues[0]?.position_sec ?? 0
      const idx = bi > 0 ? Math.floor((t - anchor) / bi) : null
      if (idx !== prevBeatIdxRef.current) {
        prevBeatIdxRef.current = idx
        setSec(t)
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    }
  }, [isPlaying, audio])

  const play = useCallback(
    (t: Track, s: number, playbackRate = 1.0) => {
      isOccupiedRef.current = true
      if (location === t.location) {
        beatIntervalRef.current = t.bpm > 0 ? 60.0 / t.bpm : 1
        prevBeatIdxRef.current = null
        playbackRateRef.current = playbackRate
        // Preserve accumulated nudge offset so beat-grid alignment is maintained across seeks
        const seekSec = Math.max(0, s + nudgeOffsetRef.current)
        audio.play(seekSec, playbackRate, gainRef.current)
        setSec(seekSec)
        setPlaybackRate(playbackRate)
        setIsPlaying(true)
      } else {
        pendingPlayRef.current = { sec: s, track: t, playbackRate }
        setTrack(t)
        setLocation(t.location ?? undefined)
      }
    },
    [audio, location],
  )

  const stop = useCallback(() => {
    isOccupiedRef.current = false
    // Cancel any deferred play
    if (pendingTimerRef.current != null) {
      clearTimeout(pendingTimerRef.current)
      pendingTimerRef.current = null
      setIsPending(false)
    }
    audio.stop()
    setIsPlaying(false)
    setPlaybackRate(1.0)
    loopStartRef.current = null
    loopEndRef.current = null
    setLoopState(null)
    nudgeOffsetRef.current = 0
    setNudgeOffset(0)
    setTrack(null)
    setLocation(undefined)
  }, [audio]) // eslint-disable-line react-hooks/exhaustive-deps

  const setVolume = useCallback(
    (v: number) => {
      gainRef.current = v
      setGainState(v)
      audio.setGain(v)
    },
    [audio],
  )

  const seekBars = useCallback(
    (bars: number) => {
      if (!trackRef.current) return
      const bi = beatIntervalRef.current
      const cur = audio.currentTimeSec()
      const newSec = Math.max(
        0,
        Math.min(trackRef.current.duration, cur + bars * 4 * bi),
      )
      audio.seekTo(newSec)
      // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
      audio.setPlaybackRate(playbackRateRef.current)
      prevBeatIdxRef.current = null
      setSec(newSec)
    },
    [audio],
  )

  // Change playback rate without restarting (for BPM sync after 2nd track starts)
  const changeRate = useCallback(
    (rate: number) => {
      playbackRateRef.current = rate
      audio.setPlaybackRate(rate)
      setPlaybackRate(rate)
    },
    [audio],
  )

  const setLoop = useCallback((s: number, e: number) => {
    loopStartRef.current = s
    loopEndRef.current = e
    setLoopState({ start: s, end: e })
  }, [])

  const clearLoop = useCallback(() => {
    loopStartRef.current = null
    loopEndRef.current = null
    setLoopState(null)
  }, [])

  const nudge = useCallback(
    (deltaSec: number) => {
      if (loopStartRef.current !== null && loopEndRef.current !== null) {
        const len = loopEndRef.current - loopStartRef.current
        loopStartRef.current = Math.max(0, loopStartRef.current + deltaSec)
        loopEndRef.current = loopStartRef.current + len
        setLoopState({ start: loopStartRef.current, end: loopEndRef.current })
      }
      nudgeOffsetRef.current += deltaSec
      setNudgeOffset(nudgeOffsetRef.current)
      const cur = audio.currentTimeSec()
      const s = Math.max(0, cur + deltaSec)
      audio.seekTo(s)
      // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
      audio.setPlaybackRate(playbackRateRef.current)
      // Reset beat index so RAF picks up the new position immediately
      prevBeatIdxRef.current = null
      setSec(s)
    },
    [audio],
  )

  const resetNudge = useCallback(() => {
    if (nudgeOffsetRef.current === 0) return
    const cur = audio.currentTimeSec()
    const s = Math.max(0, cur - nudgeOffsetRef.current)
    if (loopStartRef.current !== null && loopEndRef.current !== null) {
      const len = loopEndRef.current - loopStartRef.current
      loopStartRef.current = Math.max(
        0,
        loopStartRef.current - nudgeOffsetRef.current,
      )
      loopEndRef.current = loopStartRef.current + len
      setLoopState({ start: loopStartRef.current, end: loopEndRef.current })
    }
    nudgeOffsetRef.current = 0
    setNudgeOffset(0)
    audio.seekTo(s)
    // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
    audio.setPlaybackRate(playbackRateRef.current)
    prevBeatIdxRef.current = null
    setSec(s)
  }, [audio])

  const toggleEq = useCallback(
    (band: 'low' | 'mid' | 'high') => {
      setEqKill((prev) => {
        const next = { ...prev, [band]: !prev[band] }
        audio.setEqGain(band, next[band] ? -40 : 0)
        return next
      })
    },
    [audio],
  )

  // playRef — always points to the latest play function, used inside setTimeout callback
  const playRef = useRef(play)
  useEffect(() => {
    playRef.current = play
  }, [play])

  /**
   * Schedule play after delayMs. Cancels any previously pending play.
   * delayMs === 0 starts immediately.
   */
  const schedulePlay = useCallback(
    (t: Track, s: number, rate = 1.0, delayMs = 0) => {
      isOccupiedRef.current = true
      if (pendingTimerRef.current != null) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      if (delayMs <= 10) {
        setIsPending(false)
        playRef.current(t, s, rate)
      } else {
        setIsPending(true)
        pendingTimerRef.current = setTimeout(() => {
          pendingTimerRef.current = null
          setIsPending(false)
          playRef.current(t, s, rate)
        }, delayMs)
      }
    },
    [], // stable — reads play via ref
  )

  return {
    track,
    isPlaying,
    isPending,
    sec,
    playbackRate,
    gain,
    loop,
    nudgeOffset,
    eqKill,
    play,
    schedulePlay,
    stop,
    seekBars,
    changeRate,
    setVolume,
    setLoop,
    clearLoop,
    nudge,
    resetNudge,
    toggleEq,
    currentTimeSec: audio.currentTimeSec,
    isOccupied: () => isOccupiedRef.current,
  }
}

// ---------------------------------------------------------------------------
// TrackStrip — animated segment strip with its own RAF (isolated from parent)
// ---------------------------------------------------------------------------
interface TrackStripProps {
  t: Row
  isPlaying: boolean
  slotColor: string
  currentTimeSec: () => number
  loop: { start: number; end: number } | null
  gridBars: 1 | 2 | 4 | 8
  onPlay: (t: Track, sec: number) => void
  setLoop: (s: number, e: number) => void
  clearLoop: () => void
}

const TrackStrip = memo(function TrackStrip({
  t,
  isPlaying,
  slotColor,
  currentTimeSec,
  loop,
  gridBars,
  onPlay,
  setLoop,
  clearLoop,
}: TrackStripProps) {
  const [localSec, setLocalSec] = useState(0)
  const [beatKey, setBeatKey] = useState(0)
  const rafRef = useRef<number | null>(null)
  const prevSegRef = useRef(-1)
  const prevBeatRef = useRef(-1)
  // Long-press tracking
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressDidFireRef = useRef(false)

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      prevSegRef.current = -1
      prevBeatRef.current = -1
      setLocalSec(0)
      return
    }
    const bi = t.bpm > 0 ? 60.0 / t.bpm : 1
    const barGroupSec = gridBars * 4 * bi
    const anchor = t.hot_cues[0]?.position_sec ?? 0
    const tick = () => {
      const s = currentTimeSec()
      // Allow negative segment indices for content before the first hot-cue
      const seg = Math.floor((s - anchor) / barGroupSec)
      if (seg !== prevSegRef.current) {
        prevSegRef.current = seg
        setLocalSec(s)
      }
      // Beat-level flash: increment beatKey every beat
      const beat = Math.floor((s - anchor) / bi)
      if (beat !== prevBeatRef.current) {
        prevBeatRef.current = beat
        setBeatKey((k) => k + 1)
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    }
  }, [isPlaying, t.bpm, gridBars, currentTimeSec])

  const bi = t.bpm > 0 ? 60.0 / t.bpm : 1
  const barGroupSec = gridBars * 4 * bi
  const anchor = t.hot_cues[0]?.position_sec ?? 0
  // startSeg: segment index of the cell that covers t=0 (≤ 0 when anchor > 0)
  const startSeg = t.bpm > 0 ? Math.floor(-anchor / barGroupSec) : 0
  const endSeg = t.bpm > 0 ? Math.ceil((t.duration - anchor) / barGroupSec) : 0
  const totalCells = endSeg - startSeg + 1
  // currentSegment: actual segment index (can be negative), array index = seg - startSeg
  const currentSegment = isPlaying
    ? Math.floor((localSec - anchor) / barGroupSec)
    : Number.MIN_SAFE_INTEGER
  const currentArrayIdx = currentSegment - startSeg
  const currentCueHotcue = isPlaying
    ? t.hot_cues.reduce<{ hotcue: number; position_sec: number } | undefined>(
        (best, c) =>
          c.position_sec <= localSec &&
          (best === undefined || c.position_sec > best.position_sec)
            ? c
            : best,
        undefined,
      )?.hotcue
    : undefined

  const segHotcue = useMemo(() => {
    const m = new Map<number, { hotcue: number; sec: number }>()
    for (const cue of t.hot_cues) {
      const seg = Math.round((cue.position_sec - anchor) / barGroupSec)
      const arrayIdx = seg - startSeg
      const clamped = Math.max(0, Math.min(totalCells - 1, arrayIdx))
      const existing = m.get(clamped)
      const clampedSec = anchor + (clamped + startSeg) * barGroupSec
      const distNew = Math.abs(cue.position_sec - clampedSec)
      const distOld = existing
        ? Math.abs(existing.sec - clampedSec)
        : Infinity
      if (distNew < distOld)
        m.set(clamped, { hotcue: cue.hotcue, sec: cue.position_sec })
    }
    return m
  }, [t.hot_cues, anchor, startSeg, barGroupSec, totalCells])

  return (
    <div
      className='flex flex-1 overflow-x-auto items-stretch bg-gray-50'
      style={{ scrollbarWidth: 'none' }}
    >
      {Array.from({ length: totalCells }, (_, j) => {
        const barSec = Math.max(0, anchor + (j + startSeg) * barGroupSec)
        const hc = segHotcue.get(j)
        const isActive = j === currentArrayIdx
        const isPast = isPlaying && j < currentArrayIdx
        const isActiveCue = hc !== undefined && hc.hotcue === currentCueHotcue
        const isLooping = isActive && loop != null
        const bg = isActive
          ? slotColor
          : isPast
            ? '#fde68a'
            : hc
              ? isActiveCue
                ? slotColor
                : '#ede9fe'
              : undefined
        const textColor = isActive
          ? '#ffffff'
          : isActiveCue
            ? slotColor
            : isPast
              ? '#92400e'
              : hc
                ? '#7c3aed'
                : undefined
        return (
          <button
            key={j}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              longPressDidFireRef.current = false
              longPressTimerRef.current = setTimeout(() => {
                longPressDidFireRef.current = true
                longPressTimerRef.current = null
                // Long press: toggle loop on this cell
                if (isLooping) clearLoop()
                else setLoop(barSec, barSec + barGroupSec)
              }, 600)
            }}
            onPointerUp={() => {
              if (longPressTimerRef.current != null) {
                clearTimeout(longPressTimerRef.current)
                longPressTimerRef.current = null
              }
              if (!longPressDidFireRef.current) {
                // Short press: always play from this cell's start
                onPlay(t, barSec)
              }
            }}
            onPointerLeave={() => {
              if (longPressTimerRef.current != null) {
                clearTimeout(longPressTimerRef.current)
                longPressTimerRef.current = null
              }
            }}
            onPointerCancel={() => {
              if (longPressTimerRef.current != null) {
                clearTimeout(longPressTimerRef.current)
                longPressTimerRef.current = null
              }
            }}
            style={{
              width: 32,
              minWidth: 32,
              background: bg,
              color: textColor,
              outline: isLooping ? `2px solid ${slotColor}` : undefined,
              outlineOffset: '-2px',
            }}
            className={`relative shrink-0 text-[10px] font-mono border-r border-gray-200 transition-colors text-center ${
              isActive || isActiveCue
                ? 'font-bold'
                : hc
                  ? 'font-bold hover:bg-gray-200'
                  : isPast
                    ? 'hover:bg-amber-200'
                    : 'bg-gray-100 text-gray-400 hover:bg-gray-200 hover:text-gray-600'
            }`}
            title={
              isLooping
                ? `ループ中 — 長押しで解除`
                : isActive
                  ? `長押しでループ開始`
                  : hc
                    ? `H${hc.hotcue} @ ${formatTime(hc.sec)}  (小節 ${j * gridBars + 1})`
                    : `小節 ${j * gridBars + 1}  (${formatTime(barSec)})`
            }
          >
            {isLooping ? '⟳' : hc ? `H${hc.hotcue}` : j * gridBars + 1}
            {isActive && (
              <span
                key={beatKey}
                className='beat-flash pointer-events-none absolute inset-0 bg-white'
              />
            )}
          </button>
        )
      })}
    </div>
  )
})

// ---------------------------------------------------------------------------
// TrackRow — memoized row; only re-renders when slot assignment/state changes
// ---------------------------------------------------------------------------
interface TrackRowProps {
  t: Row
  slotIdx: 1 | 2 | null
  isPlaying: boolean
  slotColor: string
  currentTimeSec: () => number
  loop: { start: number; end: number } | null
  playbackRate: number
  gridBars: 1 | 2 | 4 | 8
  onPlay: (t: Track, sec: number) => void
  setLoop: (s: number, e: number) => void
  clearLoop: () => void
}

const noop = () => {}
const noop2 = (_s: number, _e: number) => {}
const noopTimeSec = () => 0

const TrackRow = memo(function TrackRow({
  t,
  slotIdx,
  isPlaying,
  slotColor,
  currentTimeSec,
  loop,
  gridBars,
  onPlay,
  setLoop,
  clearLoop,
}: TrackRowProps) {
  const deltaColor =
    Math.abs(t.bpmDelta) < 2
      ? '#059669'
      : Math.abs(t.bpmDelta) < 5
        ? '#d97706'
        : '#dc2626'

  return (
    <div
      className={`flex border-b border-gray-100 min-h-0${
        isPlaying ? ' sticky top-0 bottom-0 z-10' : ''
      }`}
    >
      {/* Left: track info */}
      <div
        className='w-44 shrink-0 px-2 py-1.5 flex flex-col justify-center gap-0.5 border-r border-gray-100'
        style={{ background: isPlaying ? '#f0f9ff' : '#ffffff' }}
      >
        <div className='flex items-center gap-1 min-w-0'>
          {slotIdx !== null && (
            <span
              className='shrink-0 px-1 py-0.5 text-[10px] font-bold rounded text-white'
              style={{ background: slotColor }}
            >
              {slotIdx}
            </span>
          )}
          <div className='text-xs text-gray-900 truncate font-semibold'>
            {t.title}
          </div>
        </div>
        <div className='text-[10px] text-gray-500 truncate'>
          {t.artist ?? '—'}
        </div>
        <div className='flex gap-x-2 text-[10px] font-mono'>
          <span className='text-gray-700'>{t.bpm.toFixed(1)}</span>
          <span style={{ color: deltaColor }}>
            {t.bpmDelta > 0 ? '+' : ''}
            {t.bpmDelta.toFixed(1)}
          </span>
          <span className='text-gray-400'>{formatTime(t.duration)}</span>
        </div>
      </div>
      {/* Strip */}
      <TrackStrip
        t={t}
        isPlaying={isPlaying}
        slotColor={slotIdx !== null ? slotColor : '#8b5cf6'}
        currentTimeSec={currentTimeSec}
        loop={loop}
        gridBars={gridBars}
        onPlay={onPlay}
        setLoop={setLoop}
        clearLoop={clearLoop}
      />
    </div>
  )
})

export const CandidateList = memo(function CandidateList() {
  const [sortKey, setSortKey] = useState<SortKey>('bpmDelta')
  const [sortDir, setSortDir] = useState<SortDir>('asc')

  // Two simultaneous playback slots
  const slot1 = usePlaybackSlot()
  const slot2 = usePlaybackSlot()

  // Refs for stable callbacks — updated synchronously each render so callbacks
  // always read the latest slot state without re-creating on every beat tick
  const slot1Ref = useRef(slot1)
  slot1Ref.current = slot1
  const slot2Ref = useRef(slot2)
  slot2Ref.current = slot2

  // Grid width: number of bars per strip segment and bar-sync unit (1/2/4/8)
  const [gridBars, setGridBars] = useState<1 | 2 | 4 | 8>(4)

  // Which slot is this track on? Returns slot object or null
  // Uses refs so this callback is stable and does not recreate on every beat tick
  const getSlot = useCallback(
    (trackId: number, location: string | null | undefined) => {
      const s1 = slot1Ref.current
      const s2 = slot2Ref.current
      if (s1.track?.id === trackId && s1.track?.location === location)
        return { slot: s1, idx: 1 as const }
      if (s2.track?.id === trackId && s2.track?.location === location)
        return { slot: s2, idx: 2 as const }
      return null
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  // How many ms until the other slot's next bar boundary (returns 0 if not playing)
  const calcBarDelayMs = useCallback(
    (otherSlot: typeof slot1): number => {
      // Only sync to a slot that is actually running audio (not loading/pending)
      if (!otherSlot.isPlaying || !otherSlot.track) return 0
      const otherBeatInterval =
        otherSlot.track.bpm > 0
          ? 60.0 / (otherSlot.track.bpm * otherSlot.playbackRate)
          : 1
      const otherAnchor = otherSlot.track.hot_cues[0]?.position_sec ?? 0
      const tOther = otherSlot.currentTimeSec()
      const syncBeats = gridBars * 4
      // Use ((x % n) + n) % n to handle negative phase (when playing before anchor)
      const rawPhase = ((tOther - otherAnchor) / otherBeatInterval) % syncBeats
      const phaseBeats = (rawPhase + syncBeats) % syncBeats
      const beatsToNextBar =
        phaseBeats < 0.01 ? syncBeats : syncBeats - phaseBeats
      return beatsToNextBar * otherBeatInterval * 1000
    },
    [gridBars],
  )

  // Assign a free (or oldest) slot for a new track
  // Uses refs so this callback (and previewPlay) is stable across beat renders
  const assignSlot = useCallback(
    (track: Track, sec: number) => {
      const s1 = slot1Ref.current
      const s2 = slot2Ref.current
      const existing = getSlot(track.id, track.location)
      if (existing) {
        // Re-seek in the same slot — immediate (already in sync)
        existing.slot.play(track, sec, existing.slot.playbackRate)
        setLastBpm(track.bpm * existing.slot.playbackRate)
        return
      }
      if (!s1.isOccupied()) {
        // Slot1 free — match slot2's BPM if playing, wait for slot2's next bar
        const rate =
          s2.isPlaying && s2.track
            ? (s2.track.bpm * s2.playbackRate) / track.bpm
            : 1.0
        s1.schedulePlay(track, sec, rate, calcBarDelayMs(s2))
        setLastBpm(track.bpm * rate)
      } else if (!s2.isOccupied()) {
        // Slot2 free — slot1 adjusts BPM if actually playing, slot2 waits for slot1's next bar
        if (s1.isPlaying && s1.track) {
          const newRate1 = track.bpm / s1.track.bpm
          s1.changeRate(newRate1)
        }
        s2.schedulePlay(track, sec, 1.0, calcBarDelayMs(s1))
        setLastBpm(track.bpm)
      } else {
        // Both occupied — replace slot1; wait for slot2's next bar
        const rate =
          s2.isPlaying && s2.track
            ? (s2.track.bpm * s2.playbackRate) / track.bpm
            : 1.0
        s1.schedulePlay(track, sec, rate, calcBarDelayMs(s2))
        setLastBpm(track.bpm * rate)
      }
    },
    [getSlot, calcBarDelayMs],
  )

  const previewPlay = useCallback(
    (track: Track, sec: number) => assignSlot(track, sec),
    [assignSlot],
  )

  const { deckA, setDeckA, bpmRange, searchQuery, candidatePlaylistId } =
    useStore()

  // Debounce search query for API requests — prevents a new fetch on every keystroke
  const [debouncedQuery, setDebouncedQuery] = useState(searchQuery)
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(searchQuery), 300)
    return () => clearTimeout(id)
  }, [searchQuery])

  // Last-started effective BPM — persists after stop, used as candidate filter reference
  const [lastBpm, setLastBpm] = useState(128)

  // Sync store's deckA with the most recently active slot (never clear on stop)
  useEffect(() => {
    const active = slot1.track ?? slot2.track
    if (active) setDeckA(active)
  }, [slot1.track, slot2.track]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (candidatePlaylistId != null) {
      setSortKey('position')
      setSortDir('asc')
    } else {
      setSortKey('bpmDelta')
      setSortDir('asc')
    }
  }, [candidatePlaylistId])

  // Effective BPM = native BPM × current playback rate (accounts for BPM-match adjustment)
  const effectiveBpm = (slot: {
    track: Track | null
    isPlaying: boolean
    playbackRate: number
  }) =>
    slot.isPlaying && slot.track
      ? slot.track.bpm * slot.playbackRate
      : undefined

  // baseBpm: last-started effective BPM (falls back to deckA then lastBpm)
  const baseBpm =
    effectiveBpm(slot1) ?? effectiveBpm(slot2) ?? deckA?.bpm ?? lastBpm

  const { data: playlistTracks = [], isLoading: isLoadingPlaylist } = useQuery({
    queryKey: ['playlist-tracks', candidatePlaylistId],
    queryFn: () => fetchPlaylistTracks(candidatePlaylistId!),
    enabled: candidatePlaylistId != null,
    staleTime: Infinity,
  })

  const { data: libraryTracks = [], isLoading: isLoadingLibrary } = useQuery({
    queryKey: ['library', bpmRange, Math.round(baseBpm), debouncedQuery],
    queryFn: () =>
      fetchLibrary({
        bpm_min: baseBpm * (1 - bpmRange / 100),
        bpm_max: baseBpm * (1 + bpmRange / 100),
        q: debouncedQuery || undefined,
      }),
    enabled: candidatePlaylistId == null,
    staleTime: 60_000,
  })

  const isLoading =
    candidatePlaylistId != null ? isLoadingPlaylist : isLoadingLibrary
  const rawTracks = candidatePlaylistId != null ? playlistTracks : libraryTracks

  const filtered = useMemo(
    () =>
      rawTracks
        .map((t, i) => ({ ...t, bpmDelta: t.bpm - baseBpm, position: i }))
        .filter((t) => {
          if (!searchQuery) return true
          return (
            t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
            (t.artist ?? '').toLowerCase().includes(searchQuery.toLowerCase())
          )
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawTracks, baseBpm, searchQuery],
  )

  const visible = useMemo(
    () => sortRows(filtered, sortKey, sortDir),
    [filtered, sortKey, sortDir],
  )

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else {
      setSortKey(key)
      setSortDir('asc')
    }
  }
  const sortInd = (key: SortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  const SORT_KEYS: { key: SortKey; label: string }[] = [
    { key: 'position', label: '#' },
    { key: 'title', label: 'タイトル' },
    { key: 'artist', label: 'アーティスト' },
    { key: 'bpm', label: 'BPM' },
    { key: 'bpmDelta', label: 'ΔBPM' },
    { key: 'duration', label: '時間' },
    { key: 'hot_cues', label: 'HC' },
  ]

  return (
    <div className='flex flex-col h-full overflow-hidden'>
      {/* Sort bar */}
      <div className='flex items-center gap-1 mb-1 px-1 shrink-0 flex-wrap border-b border-gray-100 pb-1'>
        <span className='text-xs font-semibold text-gray-700 mr-1'>候補</span>
        {filtered.length > 0 && (
          <span className='text-[10px] text-gray-400 mr-2'>
            {filtered.length}件
          </span>
        )}
        {SORT_KEYS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => toggleSort(key)}
            className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
              sortKey === key
                ? 'bg-gray-200 text-gray-900 font-medium'
                : 'text-gray-400 hover:text-gray-700'
            }`}
          >
            {label}
            {sortInd(key)}
          </button>
        ))}
        <span className='text-[10px] text-gray-300 ml-2 mr-0.5'>|</span>
        <span className='text-[10px] text-gray-400 mr-0.5'>グリッド</span>
        {([1, 2, 4, 8] as const).map((b) => (
          <button
            key={b}
            onClick={() => setGridBars(b)}
            className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
              gridBars === b
                ? 'bg-violet-100 text-violet-700 font-bold'
                : 'text-gray-400 hover:text-gray-700'
            }`}
            title={`グリッド幅: ${b}小節`}
          >
            {b}
          </button>
        ))}
      </div>

      {/* List */}
      {isLoading ? (
        <div className='text-gray-400 text-xs px-2 py-4'>読み込み中…</div>
      ) : filtered.length === 0 ? (
        <div className='text-gray-400 text-xs px-2 py-4'>候補なし</div>
      ) : (
        <div className='overflow-y-auto flex-1'>
          {visible.map((t) => {
            const slotInfo = getSlot(t.id, t.location)
            const slotIdx = (slotInfo?.idx ?? null) as 1 | 2 | null
            const isPlaying = slotInfo?.slot.isPlaying ?? false
            const slotColor = slotIdx === 1 ? '#0ea5e9' : '#8b5cf6'
            return (
              <TrackRow
                key={t.id}
                t={t}
                slotIdx={slotIdx}
                isPlaying={isPlaying}
                slotColor={slotColor}
                currentTimeSec={slotInfo?.slot.currentTimeSec ?? noopTimeSec}
                loop={slotInfo?.slot.loop ?? null}
                playbackRate={slotInfo?.slot.playbackRate ?? 1}
                gridBars={gridBars}
                onPlay={previewPlay}
                setLoop={slotInfo?.slot.setLoop ?? noop2}
                clearLoop={slotInfo?.slot.clearLoop ?? noop}
              />
            )
          })}
        </div>
      )}

      {/* Fixed footer: always show both decks */}
      <div className='shrink-0 border-t border-gray-200 bg-white flex divide-x divide-gray-100'>
        {(
          [
            { slot: slot1, idx: 1, sc: '#0ea5e9' },
            { slot: slot2, idx: 2, sc: '#8b5cf6' },
          ] as const
        ).map(({ slot, idx, sc }) => {
          if (!slot.track && !slot.isPending) {
            return (
              <div
                key={idx}
                className='flex-1 flex items-center gap-2 px-2 py-1 min-w-0 opacity-30'
              >
                <span
                  className='shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded text-white'
                  style={{ background: sc }}
                >
                  {idx}
                </span>
                <span className='text-[10px] text-gray-400'>— 未選択 —</span>
              </div>
            )
          }
          if (!slot.track && slot.isPending) {
            return (
              <div
                key={idx}
                className='flex-1 flex items-center gap-2 px-2 py-1 min-w-0'
              >
                <span
                  className='shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded text-white'
                  style={{ background: sc }}
                >
                  {idx}
                </span>
                <span className='text-[10px] text-amber-600 font-medium animate-pulse'>
                  次の小節頭で再生…
                </span>
                <button
                  onClick={() => slot.stop()}
                  className='shrink-0 ml-auto px-2 py-0.5 text-xs rounded font-medium bg-red-500 text-white hover:bg-red-600 transition-colors'
                >
                  ✕
                </button>
              </div>
            )
          }
          // At this point slot.track is guaranteed non-null (both null branches returned above)
          const slotTrack = slot.track!
          return (
            <div
              key={idx}
              className='flex-1 flex items-center gap-2 px-2 py-1 min-w-0'
            >
              <span
                className='shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded text-white'
                style={{ background: sc }}
              >
                {idx}
              </span>
              <div className='flex-1 min-w-0'>
                <div className='text-xs text-gray-900 truncate font-semibold'>
                  {slotTrack.title}
                </div>
                <div className='text-[10px] text-gray-500 font-mono'>
                  {slotTrack.bpm.toFixed(1)} BPM
                  {Math.abs(slot.playbackRate - 1) > 0.005 && (
                    <span className='text-amber-600 ml-1'>
                      ×{slot.playbackRate.toFixed(3)}
                    </span>
                  )}
                </div>
              </div>
              <span className='shrink-0 text-[10px] font-mono text-gray-400'>
                {formatTime(slot.sec)}
              </span>
              {slot.isPlaying && slot.track && (
                <>
                  <button
                    onClick={() =>
                      slot.nudge(
                        -60 / (slot.track!.bpm * slot.playbackRate) / 4,
                      )
                    }
                    className='shrink-0 px-1 py-0.5 text-[10px] rounded font-mono bg-gray-100 text-gray-600 hover:bg-gray-200'
                    title='−1/4拍ずらす'
                  >
                    ◄
                  </button>
                  {(() => {
                    const beatSec = 60 / (slot.track.bpm * slot.playbackRate)
                    const offsetBeats = slot.nudgeOffset / beatSec
                    const nonZero = Math.abs(offsetBeats) > 0.01
                    return (
                      <button
                        onClick={() => slot.resetNudge()}
                        className='shrink-0 px-1.5 py-0.5 text-[10px] rounded font-mono transition-colors'
                        style={{
                          background: nonZero ? '#fef3c7' : '#f3f4f6',
                          color: nonZero ? '#92400e' : '#9ca3af',
                          minWidth: 42,
                        }}
                        title='ズレリセット'
                      >
                        {nonZero
                          ? `${offsetBeats > 0 ? '+' : ''}${offsetBeats.toFixed(2)}拍`
                          : '°0拍'}
                      </button>
                    )
                  })()}
                  <button
                    onClick={() =>
                      slot.nudge(60 / (slot.track!.bpm * slot.playbackRate) / 4)
                    }
                    className='shrink-0 px-1 py-0.5 text-[10px] rounded font-mono bg-gray-100 text-gray-600 hover:bg-gray-200'
                    title='+1/4拍ずらす'
                  >
                    ►
                  </button>
                </>
              )}
              <input
                type='range'
                min={0}
                max={1}
                step={0.01}
                value={slot.gain}
                onChange={(e) => slot.setVolume(Number(e.target.value))}
                className='w-16'
                style={{ accentColor: sc }}
                title={`音量 ${Math.round(slot.gain * 100)}%`}
              />
              {(['low', 'mid', 'high'] as const).map((band) => {
                const killed = slot.eqKill[band]
                const label = band === 'low' ? 'L' : band === 'mid' ? 'M' : 'H'
                return (
                  <button
                    key={band}
                    onClick={() => slot.toggleEq(band)}
                    className='shrink-0 px-1.5 py-0.5 text-[10px] rounded font-bold transition-colors'
                    style={{
                      background: killed ? '#fee2e2' : '#f3f4f6',
                      color: killed ? '#dc2626' : '#9ca3af',
                    }}
                    title={`${label === 'L' ? '低域' : label === 'M' ? '中域' : '高域'} ${killed ? 'KILL中' : 'KILL'}`}
                  >
                    {label}
                  </button>
                )
              })}
              {/* Sync to other slot */}
              {(() => {
                const otherSlot = idx === 1 ? slot2 : slot1
                const otherSc = idx === 1 ? '#8b5cf6' : '#0ea5e9'
                const otherIdx = idx === 1 ? 2 : 1
                const canSync =
                  slot.isPlaying &&
                  slot.track &&
                  otherSlot.isPlaying &&
                  otherSlot.track
                return (
                  <button
                    onClick={() => {
                      if (!slot.track || !otherSlot.track) return
                      const targetBpm =
                        otherSlot.track.bpm * otherSlot.playbackRate
                      slot.changeRate(targetBpm / slot.track.bpm)
                    }}
                    disabled={!canSync}
                    className='shrink-0 px-1.5 py-0.5 text-[9px] rounded font-mono transition-colors disabled:opacity-20 bg-gray-100 hover:bg-gray-200'
                    style={{ color: otherSc }}
                    title={`→${otherIdx} のBPMに合わせる`}
                  >
                    →{otherIdx}
                  </button>
                )
              })()}
              <button
                onClick={() => slot.stop()}
                disabled={!slot.isPlaying && !slot.isPending}
                className='shrink-0 px-2 py-0.5 text-xs rounded font-medium bg-red-500 text-white hover:bg-red-600 disabled:opacity-30 transition-colors'
              >
                ■
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
})
