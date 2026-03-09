import { useQuery } from '@tanstack/react-query'
import { fetchPlaylists } from './api'
import { useStore } from './store'
import { CandidateList } from './components/CandidateList'
import { MixList } from './components/MixList'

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

      {/* Main */}
      <div className='flex flex-col flex-1 p-2 overflow-hidden'>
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
