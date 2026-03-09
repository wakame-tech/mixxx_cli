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
  const [gain, setGainState] = useState(1.0)
  const gainRef = useRef(1.0)
  const rafRef = useRef<number | null>(null)
  const beatIntervalRef = useRef(1)
  const prevBeatIdxRef = useRef<number | null>(null)
  const pendingPlayRef = useRef<{
    sec: number
    track: Track
    playbackRate: number
  } | null>(null)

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
    audio.play(pending.sec, pending.playbackRate, gainRef.current)
    setSec(pending.sec)
    setPlaybackRate(pending.playbackRate)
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
      if (location === t.location) {
        beatIntervalRef.current = t.bpm > 0 ? 60.0 / t.bpm : 1
        prevBeatIdxRef.current = null
        audio.play(s, playbackRate, gainRef.current)
        setSec(s)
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
    audio.stop()
    setIsPlaying(false)
    setPlaybackRate(1.0)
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
      setSec(newSec)
    },
    [audio],
  )

  // Change playback rate without restarting (for BPM sync after 2nd track starts)
  const changeRate = useCallback(
    (rate: number) => {
      audio.setPlaybackRate(rate)
      setPlaybackRate(rate)
    },
    [audio],
  )

  return {
    track,
    isPlaying,
    sec,
    playbackRate,
    gain,
    play,
    stop,
    seekBars,
    changeRate,
    setVolume,
    currentTimeSec: audio.currentTimeSec,
  }
}

export const CandidateList = memo(function CandidateList() {
  const [sortKey, setSortKey] = useState<SortKey>('bpmDelta')
  const [sortDir, setSortDir] = useState<SortDir>('asc')

  // Two simultaneous playback slots
  const slot1 = usePlaybackSlot()
  const slot2 = usePlaybackSlot()

  // Which slot is this track on? Returns slot object or null
  const getSlot = useCallback(
    (trackId: number) => {
      if (slot1.track?.id === trackId) return { slot: slot1, idx: 1 }
      if (slot2.track?.id === trackId) return { slot: slot2, idx: 2 }
      return null
    },
    [slot1, slot2],
  )

  // Snap rawSec of newTrack to align with otherSlot's next bar boundary
  const calcBarSyncSec = useCallback(
    (
      rawSec: number,
      newTrack: Track,
      newRate: number,
      otherSlot: typeof slot1,
    ): number => {
      if (!otherSlot.isPlaying || !otherSlot.track) return rawSec
      const otherBeatInterval =
        otherSlot.track.bpm > 0
          ? 60.0 / (otherSlot.track.bpm * otherSlot.playbackRate)
          : 1
      const otherAnchor = otherSlot.track.hot_cues[0]?.position_sec ?? 0
      const tOther = otherSlot.currentTimeSec()
      // 4小節 = 16拍 単位で同期
      const phaseBeats = ((tOther - otherAnchor) / otherBeatInterval) % 16
      const beatsToNextBar = phaseBeats < 0.01 ? 16 : 16 - phaseBeats

      const selfBeatInterval =
        newTrack.bpm > 0 ? 60.0 / (newTrack.bpm * newRate) : 1
      const selfAnchor = newTrack.hot_cues[0]?.position_sec ?? 0
      const selfBarInterval = selfBeatInterval * 16
      const selfBarBoundary =
        selfAnchor +
        Math.ceil((rawSec - selfAnchor) / selfBarInterval) * selfBarInterval
      return Math.max(0, selfBarBoundary - beatsToNextBar * selfBeatInterval)
    },
    [slot1, slot2], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Assign a free (or oldest) slot for a new track
  const assignSlot = useCallback(
    (track: Track, sec: number) => {
      const existing = getSlot(track.id)
      if (existing) {
        // Re-play in the same slot (seek / segment click) — apply bar sync with other slot
        const otherSlot = existing.idx === 1 ? slot2 : slot1
        const syncedSec = calcBarSyncSec(
          sec,
          track,
          existing.slot.playbackRate,
          otherSlot,
        )
        existing.slot.play(track, syncedSec, existing.slot.playbackRate)
        setLastBpm(track.bpm * existing.slot.playbackRate)
        return
      }
      if (!slot1.isPlaying) {
        // Slot1 free — if slot2 is playing, adjust slot1 to match slot2's effective BPM
        const rate =
          slot2.isPlaying && slot2.track
            ? (slot2.track.bpm * slot2.playbackRate) / track.bpm
            : 1.0
        const syncedSec = calcBarSyncSec(sec, track, rate, slot2)
        slot1.play(track, syncedSec, rate)
        setLastBpm(track.bpm * rate)
      } else if (!slot2.isPlaying) {
        // Slot2 free — new track2 plays at 1.0, slot1 adjusts to match track2's BPM
        const newRate1 = slot1.track ? track.bpm / slot1.track.bpm : 1.0
        slot1.changeRate(newRate1)
        const syncedSec = calcBarSyncSec(sec, track, 1.0, slot1)
        slot2.play(track, syncedSec, 1.0)
        setLastBpm(track.bpm)
      } else {
        // Both occupied — replace slot1; match slot2's effective BPM, bar-sync on slot2
        const rate =
          slot2.isPlaying && slot2.track
            ? (slot2.track.bpm * slot2.playbackRate) / track.bpm
            : 1.0
        const syncedSec = calcBarSyncSec(sec, track, rate, slot2)
        slot1.play(track, syncedSec, rate)
        setLastBpm(track.bpm * rate)
      }
    },
    [getSlot, slot1, slot2],
  )

  const previewPlay = useCallback(
    (track: Track, sec: number) => assignSlot(track, sec),
    [assignSlot],
  )

  const { deckA, setDeckA, bpmRange, searchQuery, candidatePlaylistId } =
    useStore()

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
    queryKey: ['library', bpmRange, Math.round(baseBpm), searchQuery],
    queryFn: () =>
      fetchLibrary({
        bpm_min: baseBpm * (1 - bpmRange / 100),
        bpm_max: baseBpm * (1 + bpmRange / 100),
        q: searchQuery || undefined,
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
      <div className='flex items-center gap-1 mb-1 px-1 shrink-0 flex-wrap'>
        <span className='text-xs font-bold text-[#a6e3a1] mr-1'>候補</span>
        {filtered.length > 0 && (
          <span className='text-[10px] text-[#6c7086] mr-2'>
            {filtered.length}件
          </span>
        )}
        {SORT_KEYS.map(({ key, label }) => (
          <button
            key={key}
            onClick={() => toggleSort(key)}
            className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
              sortKey === key
                ? 'bg-[#45475a] text-[#cdd6f4]'
                : 'bg-[#1e1e2e] text-[#6c7086] hover:text-[#cdd6f4]'
            }`}
          >
            {label}
            {sortInd(key)}
          </button>
        ))}
      </div>

      {/* List */}
      {isLoading ? (
        <div className='text-[#6c7086] text-xs px-2'>読み込み中…</div>
      ) : filtered.length === 0 ? (
        <div className='text-[#6c7086] text-xs px-2'>候補なし</div>
      ) : (
        <div className='overflow-y-auto flex-1'>
          {visible.map((t) => {
            const deltaColor =
              Math.abs(t.bpmDelta) < 2
                ? '#a6e3a1'
                : Math.abs(t.bpmDelta) < 5
                  ? '#f9e2af'
                  : '#f38ba8'

            // Determine which slot (if any) is playing this track
            const slotInfo = getSlot(t.id)
            const isThisPreviewing =
              slotInfo !== null && slotInfo.slot.isPlaying
            const activeSlotSec = slotInfo?.slot.sec ?? 0
            const slotIdx = slotInfo?.idx ?? null
            // Slot badge colors: slot 1 = cyan, slot 2 = mauve
            const slotColor = slotIdx === 1 ? '#89dceb' : '#cba6f7'

            const bi = t.bpm > 0 ? 60.0 / t.bpm : 1
            // 4-bar segment index: each button covers 4 bars = 16 beats
            const barGroupSec = 16 * bi
            // Strip always starts from 0 (anchorSec used only for beat-grid RAF)
            const totalSegments =
              t.bpm > 0 ? Math.ceil(t.duration / barGroupSec) : 0
            const currentSegment = isThisPreviewing
              ? Math.floor(activeSlotSec / barGroupSec)
              : -1
            // last hotcue at or before playhead
            const currentCueHotcue = isThisPreviewing
              ? [...t.hot_cues]
                  .filter((c) => c.position_sec <= activeSlotSec)
                  .sort((a, b) => b.position_sec - a.position_sec)[0]?.hotcue
              : undefined

            // Map each hotcue to the nearest bar segment index (from 0).
            const segHotcue = new Map<number, { hotcue: number; sec: number }>()
            for (const cue of t.hot_cues) {
              const seg = Math.round(cue.position_sec / barGroupSec)
              const clamped = Math.max(0, Math.min(totalSegments, seg))
              const existing = segHotcue.get(clamped)
              const distNew = Math.abs(cue.position_sec - clamped * barGroupSec)
              const distOld = existing
                ? Math.abs(existing.sec - clamped * barGroupSec)
                : Infinity
              if (distNew < distOld)
                segHotcue.set(clamped, {
                  hotcue: cue.hotcue,
                  sec: cue.position_sec,
                })
            }

            return (
              <div
                key={t.id}
                className='flex border-b border-[#313244] min-h-0'
              >
                {/* Left: track info only (controls moved to footer) */}
                <div className='w-44 shrink-0 px-2 py-1.5 flex flex-col justify-center gap-0.5 border-r border-[#313244] bg-[#1e1e2e]'>
                  <div className='flex items-center gap-1 min-w-0'>
                    {slotIdx !== null && (
                      <span
                        className='shrink-0 px-1 py-0.5 text-[10px] font-bold rounded'
                        style={{ background: slotColor, color: '#1e1e2e' }}
                      >
                        {slotIdx}
                      </span>
                    )}
                    <div className='text-xs text-[#cdd6f4] truncate font-semibold'>
                      {t.title}
                    </div>
                  </div>
                  <div className='text-[10px] text-[#6c7086] truncate'>
                    {t.artist ?? '—'}
                  </div>
                  <div className='flex gap-x-2 text-[10px] font-mono'>
                    <span className='text-[#89b4fa]'>{t.bpm.toFixed(1)}</span>
                    <span style={{ color: deltaColor }}>
                      {t.bpmDelta > 0 ? '+' : ''}
                      {t.bpmDelta.toFixed(1)}
                    </span>
                    <span className='text-[#6c7086]'>
                      {formatTime(t.duration)}
                    </span>
                  </div>
                </div>

                {/* Right: quick-play strip — 4-bar segments, hotcue-mapped segments highlighted */}
                <div
                  className='flex flex-1 overflow-x-auto items-stretch bg-[#181825]'
                  style={{ scrollbarWidth: 'none' }}
                >
                  {Array.from({ length: totalSegments + 1 }, (_, i) => {
                    const barSec = i * barGroupSec
                    const hc = segHotcue.get(i)
                    // Always play from bar start (hotcue mapping is label-only)
                    const playSec = barSec
                    const isActive = currentSegment === i
                    const isActiveCue =
                      hc !== undefined && hc.hotcue === currentCueHotcue
                    // Active: slot color. Hotcue segment (inactive): subtle purple tint
                    const bg = isActive
                      ? slotColor
                      : hc
                        ? isActiveCue
                          ? slotColor
                          : '#2a273f'
                        : undefined
                    const textColor =
                      isActive || isActiveCue
                        ? '#1e1e2e'
                        : hc
                          ? '#cba6f7'
                          : undefined
                    return (
                      <button
                        key={i}
                        onClick={() => previewPlay(t, playSec)}
                        style={{
                          width: 32,
                          minWidth: 32,
                          background: bg,
                          color: textColor,
                        }}
                        className={`shrink-0 text-[10px] font-mono border-r border-[#1e1e2e] transition-colors text-center ${
                          isActive || isActiveCue
                            ? 'font-bold'
                            : !hc
                              ? 'bg-[#313244] text-[#6c7086] hover:bg-[#45475a] hover:text-[#cdd6f4]'
                              : 'hover:bg-[#45475a]'
                        }`}
                        title={
                          hc
                            ? `H${hc.hotcue} @ ${formatTime(hc.sec)}  (小節 ${i * 4 + 1})`
                            : `小節 ${i * 4 + 1}  (${formatTime(barSec)})`
                        }
                      >
                        {hc ? `H${hc.hotcue}` : i * 4 + 1}
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Fixed footer: always show both decks */}
      <div className='shrink-0 border-t border-[#313244] bg-[#181825] flex divide-x divide-[#313244]'>
        {(
          [
            { slot: slot1, idx: 1 },
            { slot: slot2, idx: 2 },
          ] as const
        ).map(({ slot, idx }) => {
          const sc = idx === 1 ? '#89dceb' : '#cba6f7'
          if (!slot.track) {
            return (
              <div
                key={idx}
                className='flex-1 flex items-center gap-2 px-2 py-1 min-w-0 opacity-30'
              >
                <span
                  className='shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded'
                  style={{ background: sc, color: '#1e1e2e' }}
                >
                  {idx}
                </span>
                <span className='text-[10px] text-[#6c7086]'>— 未選択 —</span>
              </div>
            )
          }
          return (
            <div
              key={idx}
              className='flex-1 flex items-center gap-2 px-2 py-1 min-w-0'
            >
              <span
                className='shrink-0 px-1.5 py-0.5 text-[10px] font-bold rounded'
                style={{ background: sc, color: '#1e1e2e' }}
              >
                {idx}
              </span>
              <div className='flex-1 min-w-0'>
                <div className='text-xs text-[#cdd6f4] truncate font-semibold'>
                  {slot.track.title}
                </div>
                <div className='text-[10px] text-[#6c7086] font-mono'>
                  {slot.track.bpm.toFixed(1)} BPM
                  {Math.abs(slot.playbackRate - 1) > 0.005 && (
                    <span className='text-[#f9e2af] ml-1'>
                      ×{slot.playbackRate.toFixed(3)}
                    </span>
                  )}
                </div>
              </div>
              <span className='shrink-0 text-[10px] font-mono text-[#6c7086]'>
                {formatTime(slot.sec)}
              </span>
              <input
                type='range'
                min={0}
                max={1}
                step={0.01}
                value={slot.gain}
                onChange={(e) => slot.setVolume(Number(e.target.value))}
                className='w-16 accent-[#cba6f7]'
                title={`音量 ${Math.round(slot.gain * 100)}%`}
              />
              <button
                onClick={() => slot.seekBars(-4)}
                disabled={!slot.isPlaying}
                className='shrink-0 px-1.5 py-0.5 text-[10px] rounded font-mono bg-[#313244] text-[#cdd6f4] hover:bg-[#45475a] disabled:opacity-30'
                title='4小節戻る'
              >
                «4
              </button>
              <button
                onClick={() => slot.seekBars(4)}
                disabled={!slot.isPlaying}
                className='shrink-0 px-1.5 py-0.5 text-[10px] rounded font-mono bg-[#313244] text-[#cdd6f4] hover:bg-[#45475a] disabled:opacity-30'
                title='4小節進む'
              >
                4»
              </button>
              <button
                onClick={() => slot.stop()}
                disabled={!slot.isPlaying}
                className='shrink-0 px-2 py-0.5 text-xs rounded font-semibold bg-[#f38ba8] text-[#1e1e2e] hover:bg-[#eba0ac] disabled:opacity-30'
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
