import { useState, useCallback, useEffect, useRef } from 'react'
import type { HotCue, Track } from '../types'
import { BeatGrid } from './BeatGrid'
import type { useDeckAudio } from '../hooks/useAudio'

type AudioHandle = ReturnType<typeof useDeckAudio>

export interface DeckLiveState {
  anchorSec: number
  beatInterval: number
  isPlaying: boolean
  currentSec: () => number
}

interface DeckProps {
  label: string
  track: Track | null
  audio: AudioHandle
  targetBpm?: number
  selectedHotcue: number
  onHotcueChange: (n: number) => void
  otherPlayheadSec?: number
  isDeckA?: boolean
  /** bars before hotcue to start playback (also determines BeatGrid zoom window) */
  previewBars?: number
  /** seconds offset from anchor of the other deck (for bar-level sync) */
  syncOffsetSec?: number
  /** called every RAF frame with this deck's playhead offset from anchor */
  onSyncOffset?: (offsetSec: number) => void
  /** this deck writes its live state here each render so the other deck can read it */
  liveRef?: React.MutableRefObject<DeckLiveState | null>
  /** other deck's live state ref — used for bar-level sync on play */
  otherLiveRef?: React.MutableRefObject<DeckLiveState | null>
}

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function Deck({
  label,
  track,
  audio,
  targetBpm,
  selectedHotcue,
  onHotcueChange,
  otherPlayheadSec,
  isDeckA = false,
  previewBars = 4,
  syncOffsetSec,
  onSyncOffset,
  liveRef,
  otherLiveRef,
}: DeckProps) {
  const [isPlaying, setIsPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [isLooping, setIsLooping] = useState(false)
  const [volume, setVolume] = useState(1.0)
  const { isLoading } = audio
  const rafRef = useRef<number | null>(null)
  const loopRef = useRef<{ start: number; end: number } | null>(null)
  const volumeRef = useRef(1.0)
  const playbackRateRef = useRef(1.0)
  const onSyncOffsetRef = useRef(onSyncOffset)
  useEffect(() => {
    onSyncOffsetRef.current = onSyncOffset
  }, [onSyncOffset])

  // Refs for beat-coarsening (kept in sync with derived values)
  const beatIntervalRef = useRef(1)
  const anchorSecRef = useRef(0)
  const prevBeatIdxRef = useRef<number | null>(null)

  // Keep playhead in sync with audio element via requestAnimationFrame
  // setPlayheadSec / onSyncOffset are throttled to beat boundaries to prevent
  // 60fps React re-renders propagating up through App to both Deck components.
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
      return
    }
    const tick = () => {
      const t = audio.currentTimeSec()
      const loop = loopRef.current
      if (loop != null && t >= loop.end) {
        // Loop-back: always fire immediately
        audio.seekTo(loop.start)
        // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
        audio.setPlaybackRate(playbackRateRef.current)
        setPlayheadSec(loop.start)
        prevBeatIdxRef.current = null
      } else {
        // Only update state when beat index changes
        const bi = beatIntervalRef.current
        const idx = bi > 0 ? Math.floor((t - anchorSecRef.current) / bi) : null
        if (idx !== prevBeatIdxRef.current) {
          prevBeatIdxRef.current = idx
          setPlayheadSec(t)
        }
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current)
    }
  }, [isPlaying, audio])

  const playbackRate = track && targetBpm ? targetBpm / track.bpm : 1.0

  const selectedCue: HotCue | undefined = track?.hot_cues.find(
    (c) => c.hotcue === selectedHotcue,
  )

  const anchorSec = track?.hot_cues[0]?.position_sec ?? 0

  // Update refs inline (not in useEffect) to avoid triggering extra renders
  anchorSecRef.current = anchorSec
  const bpm = (track?.bpm ?? 0) * playbackRate
  beatIntervalRef.current = bpm > 0 ? 60.0 / bpm : 1
  playbackRateRef.current = playbackRate

  // Expose live state to the other deck
  if (liveRef) {
    liveRef.current = {
      anchorSec,
      beatInterval: beatIntervalRef.current,
      isPlaying,
      currentSec: audio.currentTimeSec,
    }
  }

  /** Snap offsetSec to align bar boundaries with the other playing deck */
  const barSyncOffset = useCallback(
    (rawOffsetSec: number): number => {
      const other = otherLiveRef?.current
      if (!other?.isPlaying || beatIntervalRef.current <= 0) return rawOffsetSec
      const tOther = other.currentSec()
      const phaseBeats = ((tOther - other.anchorSec) / other.beatInterval) % 4
      // beats remaining until other deck's next bar (if already at boundary, wait 4 more beats)
      const beatsToNextBar = phaseBeats < 0.01 ? 4 : 4 - phaseBeats
      const barIntervalB = beatIntervalRef.current * 4
      // nearest bar boundary of this deck at or after rawOffsetSec
      const barBoundaryB =
        anchorSecRef.current +
        Math.ceil((rawOffsetSec - anchorSecRef.current) / barIntervalB) *
          barIntervalB
      // step back so we arrive at barBoundaryB exactly when other reaches its next bar
      return Math.max(
        0,
        barBoundaryB - beatsToNextBar * beatIntervalRef.current,
      )
    },
    [otherLiveRef],
  )

  const playFromCue = useCallback(
    (cue?: HotCue) => {
      if (!track) return
      const targetCue = cue ?? selectedCue
      const rawOffset = targetCue ? targetCue.position_sec : 0
      const offsetSec = barSyncOffset(rawOffset)
      audio.play(offsetSec, playbackRate, volumeRef.current)
      setPlayheadSec(offsetSec)
      setIsPlaying(true)
    },
    [track, selectedCue, audio, playbackRate, barSyncOffset],
  )

  const playFromSeek = useCallback(
    (sec: number) => {
      const offsetSec = barSyncOffset(sec)
      audio.play(offsetSec, playbackRate, volumeRef.current)
      setPlayheadSec(offsetSec)
      setIsPlaying(true)
    },
    [audio, playbackRate, barSyncOffset],
  )

  const stop = useCallback(() => {
    // Notify parent of last known position (used as centerSec for the other deck while stopped)
    onSyncOffsetRef.current?.(audio.currentTimeSec())
    audio.stop()
    setIsPlaying(false)
    loopRef.current = null
    setIsLooping(false)
  }, [audio])

  const toggleLoop = useCallback(() => {
    if (!track) return
    if (isLooping) {
      loopRef.current = null
      setIsLooping(false)
    } else {
      const cuePos = selectedCue?.position_sec ?? anchorSec
      const rawLoopStart = Math.max(
        0,
        cuePos - (previewBars * 4 * 60) / track.bpm,
      )
      loopRef.current = { start: rawLoopStart, end: cuePos }
      setIsLooping(true)
      if (!isPlaying) {
        const loopStart = barSyncOffset(rawLoopStart)
        audio.play(loopStart, playbackRate, volumeRef.current)
        setPlayheadSec(loopStart)
        setIsPlaying(true)
      }
    }
  }, [
    track,
    isLooping,
    isPlaying,
    selectedCue,
    anchorSec,
    previewBars,
    audio,
    playbackRate,
    barSyncOffset,
  ])

  const handleVolumeChange = useCallback(
    (v: number) => {
      setVolume(v)
      volumeRef.current = v
      audio.setGain(v)
    },
    [audio],
  )

  /** ±N小節シーク（再生中はそのまま継続、停止中は位置だけ更新） */
  const seekBars = useCallback(
    (bars: number) => {
      if (!track) return
      const bi = beatIntervalRef.current
      const current = audio.currentTimeSec()
      const newSec = Math.max(
        0,
        Math.min(track.duration, current + bars * 4 * bi),
      )
      audio.seekTo(newSec)
      // Some browsers (Safari) reset playbackRate on currentTime assignment — restore it
      audio.setPlaybackRate(playbackRateRef.current)
      prevBeatIdxRef.current = null
      setPlayheadSec(newSec)
    },
    [audio, track],
  )

  return (
    <div className='flex gap-3 p-3 bg-white border border-gray-200 rounded-lg min-w-0 items-stretch'>
      {/* Left column: info + controls (20%) */}
      <div className='flex flex-col gap-1.5 w-1/5 shrink-0 min-w-0'>
        {/* Label row */}
        <div className='flex items-center gap-2'>
          <span
            className={`text-xs font-bold px-2 py-0.5 rounded ${
              isDeckA ? 'bg-sky-500 text-white' : 'bg-violet-500 text-white'
            }`}
          >
            {label}
          </span>
          {track && (
            <span className='text-xs text-gray-400'>
              {formatTime(track.duration)}
            </span>
          )}
        </div>

        {!track ? (
          <div className='flex items-center justify-center h-20 text-gray-400 text-sm'>
            トラック未選択
          </div>
        ) : (
          <>
            {/* Track info */}
            <div className='min-w-0'>
              <p className='font-semibold text-sm text-gray-900 truncate'>
                {track.title}
              </p>
              <p className='text-xs text-gray-500 truncate'>
                {track.artist ?? '—'}
              </p>
              <div className='flex flex-wrap gap-2 mt-0.5 text-xs'>
                <span className='text-gray-700 font-mono'>
                  {track.bpm.toFixed(1)} BPM
                </span>
                {targetBpm && targetBpm !== track.bpm && (
                  <span className='text-amber-600'>
                    →{targetBpm.toFixed(1)} (
                    {((targetBpm / track.bpm - 1) * 100).toFixed(1)}%)
                  </span>
                )}
                {track.key && (
                  <span className='text-gray-500'>{track.key}</span>
                )}
              </div>
            </div>

            {/* HotCue selector */}
            <div className='flex flex-wrap gap-1'>
              {track.hot_cues.map((cue) => (
                <button
                  key={cue.hotcue}
                  onClick={() => {
                    onHotcueChange(cue.hotcue)
                    playFromCue(cue)
                  }}
                  className={`px-2 py-0.5 text-xs rounded font-mono transition-colors ${
                    cue.hotcue === selectedHotcue
                      ? isDeckA
                        ? 'bg-sky-500 text-white'
                        : 'bg-violet-500 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                  title={`${cue.cue_type} @ ${cue.position_sec.toFixed(2)}s`}
                >
                  H{cue.hotcue}
                  <span className='ml-1 text-[10px] opacity-60'>
                    {formatTime(cue.position_sec)}
                  </span>
                </button>
              ))}
            </div>

            {/* Controls: play/stop + ±4bar + loop + volume */}
            <div className='flex flex-wrap gap-1.5 items-center mt-auto'>
              <button
                onClick={isPlaying ? stop : () => playFromCue()}
                disabled={isLoading}
                className={`px-2 py-1 text-xs rounded font-medium transition-colors ${
                  isLoading
                    ? 'bg-gray-100 text-gray-400 cursor-wait'
                    : isPlaying
                      ? 'bg-red-500 text-white'
                      : 'bg-gray-900 text-white hover:bg-gray-700'
                }`}
              >
                {isLoading ? '…' : isPlaying ? '■' : '▶'}
              </button>
              <button
                onClick={() => seekBars(-4)}
                disabled={!track}
                className='px-1.5 py-1 text-xs rounded font-mono bg-gray-100 text-gray-600 hover:bg-gray-200 disabled:opacity-40 transition-colors'
                title='4小節戻る'
              >
                «4
              </button>
              <button
                onClick={() => seekBars(4)}
                disabled={!track}
                className='px-1.5 py-1 text-xs rounded font-mono bg-gray-100 text-gray-600 hover:bg-gray-200 disabled:opacity-40 transition-colors'
                title='4小節進む'
              >
                4»
              </button>
              <button
                onClick={toggleLoop}
                className={`px-2 py-1 text-xs rounded font-medium transition-colors ${
                  isLooping
                    ? 'bg-amber-400 text-white'
                    : 'bg-gray-100 text-gray-500 hover:bg-gray-200'
                }`}
                title={`${previewBars}小節ループ`}
              >
                ↺{previewBars}
              </button>
              <input
                type='range'
                min={0}
                max={1.5}
                step={0.05}
                value={volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                className={`flex-1 min-w-0 h-1 ${isDeckA ? 'accent-sky-500' : 'accent-violet-500'}`}
                title={`音量 ${Math.round(volume * 100)}%`}
              />
            </div>

            {/* 8小節ごとのクイック再生ボタン */}
            {(() => {
              const bi = 60.0 / track.bpm
              const totalBars = Math.floor(
                (track.duration - anchorSec) / (4 * bi),
              )
              const buttons = []
              for (let bar = 0; bar <= totalBars; bar += 8) {
                const sec = anchorSec + bar * 4 * bi
                buttons.push(
                  <button
                    key={bar}
                    onClick={() => playFromSeek(sec)}
                    className='shrink-0 px-1.5 py-0.5 text-[10px] rounded font-mono bg-gray-100 text-gray-500 hover:bg-gray-900 hover:text-white transition-colors'
                    title={`小節 ${bar + 1}  (${formatTime(sec)})`}
                  >
                    {bar + 1}
                  </button>,
                )
              }
              return (
                <div
                  className='flex gap-1 overflow-x-auto pb-0.5'
                  style={{ scrollbarWidth: 'none' }}
                >
                  {buttons}
                </div>
              )
            })()}
          </>
        )}
      </div>
      {/* end left column */}

      {/* Right column: BeatGrid (remaining width) */}
      <div className='flex-1 min-w-0'>
        {track && (
          <BeatGrid
            duration={track.duration}
            bpm={track.bpm * playbackRate}
            anchorSec={anchorSec}
            hotCues={track.hot_cues}
            playheadSec={playheadSec}
            playheadBSec={otherPlayheadSec}
            beginHotcue={isDeckA ? undefined : selectedHotcue}
            endHotcue={isDeckA ? selectedHotcue : undefined}
            onSeek={playFromSeek}
            centerSec={
              isPlaying
                ? playheadSec
                : syncOffsetSec != null
                  ? anchorSec + syncOffsetSec
                  : selectedCue?.position_sec
            }
            viewBars={previewBars}
          />
        )}
      </div>
    </div>
  )
}
