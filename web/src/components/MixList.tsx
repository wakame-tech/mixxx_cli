import { memo } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { MixEntry } from '../types'
import { useStore } from '../store'

function SortableRow({ entry }: { entry: MixEntry }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entry.position })
  const { removeFromMixList, updateMixEntry, setDeckA } = useStore()

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <tr ref={setNodeRef} style={style} className='hover:bg-[#313244]'>
      {/* drag handle */}
      <td
        {...attributes}
        {...listeners}
        className='px-2 py-1 text-[#6c7086] cursor-grab text-xs select-none'
      >
        ⋮⋮
      </td>
      <td className='px-2 py-1 text-xs text-[#6c7086] font-mono'>
        {entry.position + 1}
      </td>
      <td className='px-2 py-1 text-xs text-[#cdd6f4] max-w-[12rem] truncate'>
        {entry.title}
      </td>
      {/* begin hotcue */}
      <td className='px-2 py-1'>
        <input
          type='number'
          min={0}
          max={7}
          value={entry.begin_hotcue}
          onChange={(e) =>
            updateMixEntry(entry.position, {
              begin_hotcue: Number(e.target.value),
            })
          }
          className='w-10 bg-[#313244] text-[#89b4fa] text-xs rounded px-1 py-0.5 text-center'
        />
      </td>
      {/* end hotcue */}
      <td className='px-2 py-1'>
        <input
          type='number'
          min={0}
          max={7}
          value={entry.end_hotcue}
          onChange={(e) =>
            updateMixEntry(entry.position, {
              end_hotcue: Number(e.target.value),
            })
          }
          className='w-10 bg-[#313244] text-[#f87171] text-xs rounded px-1 py-0.5 text-center'
        />
      </td>
      {/* bpm */}
      <td className='px-2 py-1'>
        <input
          type='number'
          step='0.1'
          value={entry.bpm ?? ''}
          placeholder='—'
          onChange={(e) =>
            updateMixEntry(entry.position, {
              bpm: e.target.value ? Number(e.target.value) : null,
            })
          }
          className='w-16 bg-[#313244] text-[#89b4fa] text-xs rounded px-1 py-0.5 font-mono'
        />
      </td>
      {/* to_bpm */}
      <td className='px-2 py-1'>
        <input
          type='number'
          step='0.1'
          value={entry.to_bpm ?? ''}
          placeholder='—'
          onChange={(e) =>
            updateMixEntry(entry.position, {
              to_bpm: e.target.value ? Number(e.target.value) : null,
            })
          }
          className='w-16 bg-[#313244] text-[#f9e2af] text-xs rounded px-1 py-0.5 font-mono'
        />
      </td>
      {/* crossfade */}
      <td className='px-2 py-1'>
        <input
          type='number'
          step='500'
          value={entry.crossfade}
          onChange={(e) =>
            updateMixEntry(entry.position, {
              crossfade: Number(e.target.value),
            })
          }
          className='w-16 bg-[#313244] text-[#cba6f7] text-xs rounded px-1 py-0.5 font-mono'
        />
      </td>
      {/* actions */}
      <td className='px-2 py-1 flex gap-1'>
        <button
          onClick={() =>
            setDeckA({
              id: entry.id,
              title: entry.title,
              bpm: entry.bpm ?? 0,
              artist: null,
              duration: 0,
              samplerate: 44100,
              key: null,
              hot_cues: [],
              location: null,
            })
          }
          className='text-[10px] px-1.5 py-0.5 bg-[#313244] text-[#89b4fa] rounded hover:bg-[#45475a]'
        >
          A
        </button>
        <button
          onClick={() => removeFromMixList(entry.position)}
          className='text-[10px] px-1.5 py-0.5 bg-[#313244] text-[#f38ba8] rounded hover:bg-[#45475a]'
        >
          ✕
        </button>
      </td>
    </tr>
  )
}

export const MixList = memo(function MixList() {
  const { mixList, reorderMixList } = useStore()

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      const from = mixList.findIndex((e) => e.position === active.id)
      const to = mixList.findIndex((e) => e.position === over.id)
      reorderMixList(from, to)
    }
  }

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(mixList, null, 2)], {
      type: 'application/json',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'mix.json'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className='flex flex-col gap-2 p-3 bg-[#181825] border-t border-[#313244]'>
      <div className='flex items-center justify-between'>
        <span className='text-xs font-bold text-[#cdd6f4]'>
          ミックスリスト ({mixList.length} トラック)
        </span>
        <button
          onClick={exportJson}
          disabled={mixList.length === 0}
          className='text-xs px-3 py-1 bg-[#a6e3a1] text-[#1e1e2e] rounded font-bold disabled:opacity-30 hover:bg-[#94e2d5] transition-colors'
        >
          ↓ mix.json エクスポート
        </button>
      </div>

      {mixList.length === 0 ? (
        <p className='text-[#6c7086] text-xs'>
          デッキ A/B で試聴し「確定 →」ボタンで追加
        </p>
      ) : (
        <div className='overflow-x-auto'>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <table className='w-full text-left border-collapse min-w-max'>
              <thead>
                <tr className='text-[10px] text-[#6c7086] uppercase'>
                  <th className='px-2 py-1 w-6' />
                  <th className='px-2 py-1'>#</th>
                  <th className='px-2 py-1'>タイトル</th>
                  <th className='px-2 py-1 text-[#89b4fa]'>Begin HC</th>
                  <th className='px-2 py-1 text-[#f87171]'>End HC</th>
                  <th className='px-2 py-1'>BPM</th>
                  <th className='px-2 py-1'>→ BPM</th>
                  <th className='px-2 py-1'>CF (ms)</th>
                  <th className='px-2 py-1' />
                </tr>
              </thead>
              <SortableContext
                items={mixList.map((e) => e.position)}
                strategy={verticalListSortingStrategy}
              >
                <tbody>
                  {mixList.map((entry) => (
                    <SortableRow key={entry.position} entry={entry} />
                  ))}
                </tbody>
              </SortableContext>
            </table>
          </DndContext>
        </div>
      )}
    </div>
  )
})
