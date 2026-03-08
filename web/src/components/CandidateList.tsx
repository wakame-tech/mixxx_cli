import { useState, useEffect, useMemo, memo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchLibrary, fetchPlaylistTracks } from '../api'
import type { Track } from '../types'
import { useStore } from '../store'

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

type SortKey = 'position' | 'title' | 'artist' | 'bpm' | 'bpmDelta' | 'duration' | 'hot_cues'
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

export const CandidateList = memo(function CandidateList() {
  const [sortKey, setSortKey] = useState<SortKey>('bpmDelta')
  const [sortDir, setSortDir] = useState<SortDir>('asc')

  const {
    deckA,
    setDeckA,
    setDeckAEndHotcue,
    setDeckB,
    setDeckBBeginHotcue,
    bpmRange,
    searchQuery,
    candidatePlaylistId,
  } = useStore()

  useEffect(() => {
    if (candidatePlaylistId != null) {
      setSortKey('position'); setSortDir('asc')
    } else {
      setSortKey('bpmDelta'); setSortDir('asc')
    }
  }, [candidatePlaylistId])

  const baseBpm = deckA?.bpm ?? 128

  // --- プレイリスト選択時: ID だけをキーにして1回だけ取得 → フィルタはクライアント側 ---
  const { data: playlistTracks = [], isLoading: isLoadingPlaylist } = useQuery({
    queryKey: ['playlist-tracks', candidatePlaylistId],
    queryFn: () => fetchPlaylistTracks(candidatePlaylistId!),
    enabled: candidatePlaylistId != null,
    staleTime: Infinity,
  })

  // --- 全ライブラリ: BPM フィルタはサーバー側、テキスト検索もサーバー側 ---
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

  const visible = useMemo(() => {
    const sorted = sortRows(filtered, sortKey, sortDir)
    return sorted
  }, [filtered, sortKey, sortDir])

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setSortKey(key); setSortDir('asc') }
  }
  const sortInd = (key: SortKey) =>
    sortKey === key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''

  const handleSetA = (track: Track) => {
    setDeckA(track)
    setDeckAEndHotcue(track.hot_cues[0]?.hotcue ?? 0)
  }

  const handleSetB = (track: Track) => {
    setDeckB(track)
    setDeckBBeginHotcue(track.hot_cues[0]?.hotcue ?? 0)
  }

  const thClass = 'px-2 py-1 text-[10px] text-[#6c7086] uppercase cursor-pointer select-none whitespace-nowrap border-b border-[#313244] hover:text-[#cdd6f4]'

  return (
    <div className='flex flex-col h-full overflow-hidden'>
      <div className='flex items-center gap-2 mb-2'>
        <span className='text-xs font-bold text-[#a6e3a1]'>候補リスト</span>
        {filtered.length > 0 && (
          <span className='text-[10px] text-[#6c7086]'>{filtered.length}件</span>
        )}
      </div>
      {isLoading ? (
        <div className='text-[#6c7086] text-xs'>読み込み中…</div>
      ) : filtered.length === 0 ? (
        <div className='text-[#6c7086] text-xs'>候補なし</div>
      ) : (
        <div className='overflow-auto flex-1'>
          <table className='w-full text-left border-collapse'>
            <thead className='sticky top-0 bg-[#181825] z-10'>
              <tr>
                <th className={thClass} onClick={() => toggleSort('position')}># {sortInd('position')}</th>
                <th className={thClass} onClick={() => toggleSort('title')}>タイトル{sortInd('title')}</th>
                <th className={thClass} onClick={() => toggleSort('artist')}>アーティスト{sortInd('artist')}</th>
                <th className={thClass} onClick={() => toggleSort('bpm')}>BPM{sortInd('bpm')}</th>
                <th className={thClass} onClick={() => toggleSort('bpmDelta')}>ΔBPM{sortInd('bpmDelta')}</th>
                <th className={thClass} onClick={() => toggleSort('duration')}>時間{sortInd('duration')}</th>
                <th className={thClass} onClick={() => toggleSort('hot_cues')}>HC{sortInd('hot_cues')}</th>
                <th className='px-2 py-1 border-b border-[#313244]' />
              </tr>
            </thead>
            <tbody>
              {visible.map((t) => {
                const deltaColor =
                  Math.abs(t.bpmDelta) < 2 ? '#a6e3a1'
                  : Math.abs(t.bpmDelta) < 5 ? '#f9e2af'
                  : '#f38ba8'
                return (
                  <tr
                    key={t.id}
                    className='hover:bg-[#313244] transition-colors cursor-pointer'
                    onDoubleClick={() => handleSetB(t)}
                  >
                    <td className='px-2 py-1 border-b border-[#1e1e2e] whitespace-nowrap'>
                      <span className='text-xs text-[#6c7086] font-mono'>{t.position + 1}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e]'>
                      <span className='text-[#cdd6f4] text-xs truncate max-w-40 block'>{t.title}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e]'>
                      <span className='text-[#6c7086] text-xs truncate max-w-32 block'>{t.artist ?? '—'}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e] whitespace-nowrap'>
                      <span className='text-[#89b4fa] text-xs font-mono'>{t.bpm.toFixed(1)}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e] whitespace-nowrap'>
                      <span className='text-xs font-mono' style={{ color: deltaColor }}>
                        {t.bpmDelta > 0 ? '+' : ''}{t.bpmDelta.toFixed(1)}
                      </span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e] whitespace-nowrap'>
                      <span className='text-xs text-[#6c7086] font-mono'>{formatTime(t.duration)}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e] whitespace-nowrap'>
                      <span className='text-xs text-[#cba6f7]'>{t.hot_cues.length}</span>
                    </td>
                    <td className='px-2 py-1 border-b border-[#1e1e2e]'>
                      <div className='flex gap-1'>
                        <button
                          onClick={(e) => { e.stopPropagation(); handleSetA(t) }}
                          className='text-[10px] px-2 py-0.5 bg-[#f9e2af] text-[#1e1e2e] rounded font-bold hover:bg-[#fab387] transition-colors'
                        >A</button>
                        <button
                          onClick={(e) => { e.stopPropagation(); handleSetB(t) }}
                          className='text-[10px] px-2 py-0.5 bg-[#89b4fa] text-[#1e1e2e] rounded font-bold hover:bg-[#74c7ec] transition-colors'
                        >B</button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
})
