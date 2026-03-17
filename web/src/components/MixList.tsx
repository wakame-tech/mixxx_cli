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
    <tr
      ref={setNodeRef}
      style={style}
      className='hover:bg-gray-50 border-b border-gray-100'
    >
      {/* drag handle */}
      <td
        {...attributes}
        {...listeners}
        className='px-2 py-1.5 text-gray-300 cursor-grab text-xs select-none'
      >
        ⋮⋮
      </td>
      <td className='px-2 py-1.5 text-xs text-gray-400 font-mono w-7 text-right'>
        {entry.position + 1}
      </td>
      <td className='px-2 py-1.5 text-xs text-gray-900 max-w-[14rem] truncate font-medium'>
        {entry.title}
      </td>
      {/* begin hotcue — 開始キュー: sky (action color for "in") */}
      <td className='px-2 py-1.5'>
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
          className='w-10 bg-sky-50 text-sky-700 text-xs rounded px-1 py-0.5 text-center focus:outline-none focus:ring-1 focus:ring-sky-300'
        />
      </td>
      {/* end hotcue — 終了キュー: rose (action color for "out") */}
      <td className='px-2 py-1.5'>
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
          className='w-10 bg-rose-50 text-rose-700 text-xs rounded px-1 py-0.5 text-center focus:outline-none focus:ring-1 focus:ring-rose-300'
        />
      </td>
      {/* bpm */}
      <td className='px-2 py-1.5'>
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
          className='w-16 bg-gray-100 text-gray-700 text-xs rounded px-1 py-0.5 font-mono focus:outline-none focus:ring-1 focus:ring-gray-300'
        />
      </td>
      {/* to_bpm — 目標BPM: amber (変化の状態色) */}
      <td className='px-2 py-1.5'>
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
          className='w-16 bg-amber-50 text-amber-700 text-xs rounded px-1 py-0.5 font-mono focus:outline-none focus:ring-1 focus:ring-amber-300'
        />
      </td>
      {/* crossfade */}
      <td className='px-2 py-1.5'>
        <input
          type='number'
          step='500'
          value={entry.crossfade}
          onChange={(e) =>
            updateMixEntry(entry.position, {
              crossfade: Number(e.target.value),
            })
          }
          className='w-16 bg-gray-100 text-gray-700 text-xs rounded px-1 py-0.5 font-mono focus:outline-none focus:ring-1 focus:ring-gray-300'
        />
      </td>
      {/* actions */}
      <td className='px-2 py-1.5'>
        <div className='flex gap-1'>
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
            className='text-[10px] px-1.5 py-0.5 bg-gray-100 text-gray-600 rounded hover:bg-gray-200 transition-colors'
          >
            A
          </button>
          <button
            onClick={() => removeFromMixList(entry.position)}
            className='text-[10px] px-1.5 py-0.5 bg-gray-100 text-red-500 rounded hover:bg-red-50 transition-colors'
          >
            ✕
          </button>
        </div>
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
    <div className='flex flex-col gap-2 p-3 bg-white border-t border-gray-200'>
      <div className='flex items-center justify-between'>
        <span className='text-xs font-semibold text-gray-700'>
          ミックスリスト
          {mixList.length > 0 && (
            <span className='ml-1.5 text-gray-400 font-normal'>
              {mixList.length} トラック
            </span>
          )}
        </span>
        <button
          onClick={exportJson}
          disabled={mixList.length === 0}
          className='text-xs px-3 py-1 bg-gray-900 text-white rounded font-medium disabled:opacity-30 hover:bg-gray-700 transition-colors'
        >
          mix.json をエクスポート
        </button>
      </div>

      {mixList.length === 0 ? (
        <p className='text-gray-400 text-xs py-1'>
          デッキで試聴し「確定 →」ボタンで追加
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
                <tr className='text-[10px] text-gray-400 uppercase tracking-wide border-b border-gray-200'>
                  <th className='px-2 py-1.5 w-6' />
                  <th className='px-2 py-1.5'>#</th>
                  <th className='px-2 py-1.5'>タイトル</th>
                  <th className='px-2 py-1.5 text-sky-600'>Begin HC</th>
                  <th className='px-2 py-1.5 text-rose-500'>End HC</th>
                  <th className='px-2 py-1.5'>BPM</th>
                  <th className='px-2 py-1.5 text-amber-600'>→ BPM</th>
                  <th className='px-2 py-1.5'>CF (ms)</th>
                  <th className='px-2 py-1.5' />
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
