import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { fetchPlaylists } from './api'
import { useStore } from './store'
import { Deck } from './components/Deck'
import type { DeckLiveState } from './components/Deck'
import { CandidateList } from './components/CandidateList'
import { MixList } from './components/MixList'
import { useDeckAudio, crossfadePlay } from './hooks/useAudio'

type AudioHandle = ReturnType<typeof useDeckAudio>

function CrossfadeButton({
  audioA,
  audioB,
}: {
  audioA: AudioHandle
  audioB: AudioHandle
}) {
  const {
    deckA,
    deckB,
    deckAEndHotcue,
    deckBBeginHotcue,
    crossfadeMs,
    confirmAndAdvance,
  } = useStore()

  if (!deckA || !deckB) return null

  const cueA = deckA.hot_cues.find((c) => c.hotcue === deckAEndHotcue)
  const cueB = deckB.hot_cues.find((c) => c.hotcue === deckBBeginHotcue)
  const rateA = deckB ? deckB.bpm / deckA.bpm : 1.0
  const fadeSec = crossfadeMs / 1000

  const handleCrossfade = () => {
    if (!cueA || !cueB) return
    crossfadePlay(
      audioA,
      audioB,
      cueA.position_sec,
      cueB.position_sec,
      rateA,
      1.0,
      fadeSec,
    )
  }

  return (
    <div className='flex flex-col gap-2 items-center justify-center px-3'>
      <button
        onClick={handleCrossfade}
        disabled={!cueA || !cueB}
        className='w-full text-xs px-3 py-1.5 bg-[#cba6f7] text-[#1e1e2e] rounded font-bold disabled:opacity-30 hover:bg-[#b4befe] transition-colors'
      >
        ▶ A→B フェード試聴
      </button>
      <button
        onClick={confirmAndAdvance}
        className='w-full text-xs px-3 py-1.5 bg-[#a6e3a1] text-[#1e1e2e] rounded font-bold hover:bg-[#94e2d5] transition-colors'
      >
        確定 →
      </button>
    </div>
  )
}

export default function App() {
  const {
    deckA,
    deckB,
    deckAEndHotcue,
    deckBBeginHotcue,
    setDeckAEndHotcue,
    setDeckBBeginHotcue,
    bpmRange,
    setBpmRange,
    crossfadeMs,
    setCrossfadeMs,
    searchQuery,
    setSearchQuery,
    candidatePlaylistId,
    setCandidatePlaylistId,
    previewBars,
    setPreviewBars,
  } = useStore()

  // オーディオインスタンスをAppレベルで一元管理（DeckとCrossfadeButtonで共有）
  const audioA = useDeckAudio(deckA?.location ?? undefined)
  const audioB = useDeckAudio(deckB?.location ?? undefined)

  // Live state refs for bar-level sync between decks
  const deckALiveRef = useRef<DeckLiveState | null>(null)
  const deckBLiveRef = useRef<DeckLiveState | null>(null)

  // seconds offset from anchor: shared between decks for bar-level sync
  const [syncOffsetSec, setSyncOffsetSec] = useState<number>(0)

  const { data: playlists = [] } = useQuery({
    queryKey: ['playlists'],
    queryFn: fetchPlaylists,
  })

  return (
    <div className='flex flex-col h-screen bg-[#11111b] text-[#cdd6f4] overflow-hidden'>
      {/* Header */}
      <header className='flex flex-wrap items-center gap-3 px-4 py-2 bg-[#1e1e2e] border-b border-[#313244] shrink-0'>
        <span className='font-bold text-[#cba6f7] text-sm tracking-wide'>
          DJ Mix Planner
        </span>
        <label className='flex items-center gap-1 text-xs text-[#6c7086]'>
          BPM±
          <input
            type='number'
            min={0}
            max={20}
            value={bpmRange}
            onChange={(e) => setBpmRange(Number(e.target.value))}
            className='w-10 bg-[#313244] rounded px-1 py-0.5 text-[#89b4fa] text-xs text-center'
          />
          %
        </label>
        <label className='flex items-center gap-1 text-xs text-[#6c7086]'>
          CF
          <input
            type='number'
            step={500}
            min={0}
            value={crossfadeMs}
            onChange={(e) => setCrossfadeMs(Number(e.target.value))}
            className='w-16 bg-[#313244] rounded px-1 py-0.5 text-[#cba6f7] text-xs text-center'
          />
          ms
        </label>
        <label className='flex items-center gap-1 text-xs text-[#6c7086]'>
          フェード前
          <select
            value={previewBars}
            onChange={(e) => setPreviewBars(Number(e.target.value))}
            className='bg-[#313244] rounded px-1 py-0.5 text-[#a6e3a1] text-xs'
          >
            {[1, 2, 4, 8, 16].map((n) => (
              <option key={n} value={n}>
                {n}小節
              </option>
            ))}
          </select>
        </label>
        <input
          type='text'
          placeholder='タイトル / アーティスト検索…'
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className='bg-[#313244] rounded px-2 py-0.5 text-xs text-[#cdd6f4] placeholder-[#6c7086] w-48 focus:outline-none focus:ring-1 focus:ring-[#89b4fa]'
        />
        <select
          value={candidatePlaylistId ?? ''}
          onChange={(e) =>
            setCandidatePlaylistId(
              e.target.value ? Number(e.target.value) : null,
            )
          }
          className='bg-[#313244] rounded px-2 py-0.5 text-xs text-[#cdd6f4] focus:outline-none focus:ring-1 focus:ring-[#89b4fa]'
        >
          <option value=''>全ライブラリ</option>
          {playlists
            .filter((pl) => !/^\d{4}-\d{2}-\d{2}/.test(pl.name))
            .map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
              </option>
            ))}
        </select>
      </header>

      {/* Main: deck row + candidate list column */}
      <div className='flex flex-col flex-1 gap-2 p-2 overflow-hidden'>
        {/* Deck column + crossfade sidebar */}
        <div className='flex gap-2 shrink-0'>
          {/* Deck A / B stacked vertically */}
          <div className='flex flex-col gap-2 flex-1 min-w-0'>
            <Deck
              label='DECK A'
              track={deckA}
              audio={audioA}
              targetBpm={deckB?.bpm}
              selectedHotcue={deckAEndHotcue}
              onHotcueChange={setDeckAEndHotcue}
              previewBars={previewBars}
              isDeckA
              syncOffsetSec={syncOffsetSec}
              onSyncOffset={setSyncOffsetSec}
              liveRef={deckALiveRef}
              otherLiveRef={deckBLiveRef}
            />
            <Deck
              label='DECK B'
              track={deckB}
              audio={audioB}
              selectedHotcue={deckBBeginHotcue}
              onHotcueChange={setDeckBBeginHotcue}
              previewBars={previewBars}
              isDeckA={false}
              syncOffsetSec={syncOffsetSec}
              onSyncOffset={setSyncOffsetSec}
              liveRef={deckBLiveRef}
              otherLiveRef={deckALiveRef}
            />
          </div>

          {/* Crossfade controls (right sidebar) */}
          <div className='flex flex-col justify-center shrink-0 w-28'>
            <CrossfadeButton audioA={audioA} audioB={audioB} />
            {deckA && deckB && (
              <div className='mt-2 text-center text-[10px] text-[#6c7086]'>
                {deckA.bpm.toFixed(1)} →{' '}
                <span className='text-[#f9e2af]'>{deckB.bpm.toFixed(1)}</span>
              </div>
            )}
          </div>
        </div>

        {/* Candidate list */}
        <div className='flex-1 min-w-0 overflow-hidden'>
          <CandidateList />
        </div>
      </div>

      {/* Mix list (bottom fixed) */}
      <div className='max-h-56 overflow-y-auto shrink-0'>
        <MixList />
      </div>
    </div>
  )
}
