import { create } from 'zustand'
import type { MixEntry, Track } from './types'

interface AppStore {
  // Deck A & B
  deckA: Track | null
  deckB: Track | null
  setDeckA: (t: Track | null) => void
  setDeckB: (t: Track | null) => void

  // selected hotcues per deck
  deckAEndHotcue: number
  deckBBeginHotcue: number
  setDeckAEndHotcue: (n: number) => void
  setDeckBBeginHotcue: (n: number) => void

  // crossfade duration in ms
  crossfadeMs: number
  setCrossfadeMs: (n: number) => void

  // BPM filter for candidate list (±%)
  bpmRange: number
  setBpmRange: (n: number) => void

  // bars before hotcue to start preview playback (also used for BeatGrid zoom)
  previewBars: number
  setPreviewBars: (n: number) => void

  // text search
  searchQuery: string
  setSearchQuery: (s: string) => void

  // selected playlist for candidate source
  candidatePlaylistId: number | null
  setCandidatePlaylistId: (id: number | null) => void

  // mix list
  mixList: MixEntry[]
  addToMixList: (entry: MixEntry) => void
  removeFromMixList: (pos: number) => void
  reorderMixList: (from: number, to: number) => void
  updateMixEntry: (pos: number, patch: Partial<MixEntry>) => void

  // confirm A→B and advance
  confirmAndAdvance: () => void
}

export const useStore = create<AppStore>((set, get) => ({
  deckA: null,
  deckB: null,
  setDeckA: (t) => set({ deckA: t }),
  setDeckB: (t) => set({ deckB: t }),

  deckAEndHotcue: 0,
  deckBBeginHotcue: 0,
  setDeckAEndHotcue: (n) => set({ deckAEndHotcue: n }),
  setDeckBBeginHotcue: (n) => set({ deckBBeginHotcue: n }),

  crossfadeMs: 8000,
  setCrossfadeMs: (n) => set({ crossfadeMs: n }),

  bpmRange: 6,
  setBpmRange: (n) => set({ bpmRange: n }),

  previewBars: 4,
  setPreviewBars: (n) => set({ previewBars: n }),

  searchQuery: '',
  setSearchQuery: (s) => set({ searchQuery: s }),

  candidatePlaylistId: null,
  setCandidatePlaylistId: (id) => set({ candidatePlaylistId: id }),

  mixList: [],
  addToMixList: (entry) =>
    set((s) => ({
      mixList: [...s.mixList, { ...entry, position: s.mixList.length }],
    })),
  removeFromMixList: (pos) =>
    set((s) => ({
      mixList: s.mixList
        .filter((e) => e.position !== pos)
        .map((e, i) => ({ ...e, position: i })),
    })),
  reorderMixList: (from, to) =>
    set((s) => {
      const list = [...s.mixList]
      const [item] = list.splice(from, 1)
      list.splice(to, 0, item)
      return { mixList: list.map((e, i) => ({ ...e, position: i })) }
    }),
  updateMixEntry: (pos, patch) =>
    set((s) => ({
      mixList: s.mixList.map((e) =>
        e.position === pos ? { ...e, ...patch } : e,
      ),
    })),

  confirmAndAdvance: () => {
    const {
      deckA,
      deckB,
      deckAEndHotcue,
      deckBBeginHotcue,
      crossfadeMs,
      mixList,
    } = get()
    if (!deckA || !deckB) return
    const entry: MixEntry = {
      position: mixList.length,
      id: deckA.id,
      title: deckA.title,
      begin_hotcue:
        mixList.length === 0 ? 0 : mixList[mixList.length - 1].begin_hotcue,
      begin_offset: 0,
      end_hotcue: deckAEndHotcue,
      bpm: deckA.bpm,
      to_bpm: deckB.bpm,
      crossfade: crossfadeMs,
    }
    set((s) => ({
      mixList: [...s.mixList, entry],
      deckA: deckB,
      deckAEndHotcue: deckBBeginHotcue,
      deckB: null,
    }))
  },
}))
