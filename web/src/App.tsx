import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchPlaylists } from './api'
import { useStore } from './store'
import { CandidateList } from './components/CandidateList'

export default function App() {
  const {
    bpmRange,
    setBpmRange,
    searchQuery,
    setSearchQuery,
    candidatePlaylistId,
    setCandidatePlaylistId,
  } = useStore()

  const { data: playlists = [] } = useQuery({
    queryKey: ['playlists'],
    queryFn: fetchPlaylists,
  })

  const filteredPlaylists = useMemo(
    () => playlists.filter((pl) => !/^\d{4}-\d{2}-\d{2}/.test(pl.name)),
    [playlists],
  )

  return (
    <div className='flex flex-col h-screen bg-white text-gray-900 overflow-hidden'>
      {/* Header */}
      <header className='flex flex-wrap items-center gap-4 px-4 py-2 bg-white border-b border-gray-200 shrink-0'>
        <span className='font-semibold text-gray-900 text-sm tracking-tight'>
          DJ Mix Planner
        </span>
        <div className='flex items-center gap-1'>
          <label className='text-xs text-gray-400'>BPM ±</label>
          <input
            type='number'
            min={0}
            max={20}
            value={bpmRange}
            onChange={(e) => setBpmRange(Number(e.target.value))}
            className='w-10 bg-gray-100 rounded px-1.5 py-0.5 text-gray-700 text-xs text-center focus:outline-none focus:ring-1 focus:ring-gray-300'
          />
          <span className='text-xs text-gray-400'>%</span>
        </div>
        <input
          type='text'
          placeholder='タイトル / アーティスト…'
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className='bg-gray-100 rounded px-2.5 py-1 text-xs text-gray-700 placeholder-gray-400 w-52 focus:outline-none focus:ring-1 focus:ring-gray-300'
        />
        <select
          value={candidatePlaylistId ?? ''}
          onChange={(e) =>
            setCandidatePlaylistId(
              e.target.value ? Number(e.target.value) : null,
            )
          }
          className='bg-gray-100 rounded px-2.5 py-1 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-gray-300'
        >
          <option value=''>全ライブラリ</option>
          {filteredPlaylists.map((pl) => (
            <option key={pl.id} value={pl.id}>
              {pl.name}
            </option>
          ))}
        </select>
      </header>

      {/* Main */}
      <div className='flex flex-col flex-1 p-2 overflow-hidden'>
        <div className='flex-1 min-w-0 overflow-hidden'>
          <CandidateList />
        </div>
      </div>
    </div>
  )
}
