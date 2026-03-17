export interface HotCue {
  hotcue: number
  cue_type: string
  position_samples: number
  position_sec: number
  length_samples: number
}

export interface Track {
  id: number
  title: string
  artist: string | null
  bpm: number
  duration: number
  samplerate: number
  key: string | null
  hot_cues: HotCue[]
  location: string | null
}

export interface Playlist {
  id: number
  name: string
}

export interface MixEntry {
  position: number
  id: number
  title: string
  begin_hotcue: number
  begin_offset: number
  end_hotcue: number
  bpm: number | null
  to_bpm: number | null
  crossfade: number
}
