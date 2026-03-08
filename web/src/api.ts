import type { Playlist, Track } from './types'

const BASE = ''

async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? 'GET'
  const start = performance.now()
  const res = await fetch(url, init)
  const ms = (performance.now() - start).toFixed(0)
  const icon = res.ok ? '✅' : '❌'
  console.log(`${icon} ${method} ${url} → ${res.status} (${ms}ms)`)
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    if (body) console.error('  Response body:', body)
    throw new Error(`${res.status} ${res.statusText}: ${url}`)
  }
  return res
}

export async function fetchPlaylists(): Promise<Playlist[]> {
  const res = await apiFetch(`${BASE}/api/playlists`)
  return res.json()
}

export async function fetchPlaylistTracks(
  playlistId: number,
): Promise<Track[]> {
  const res = await apiFetch(`${BASE}/api/playlists/${playlistId}/tracks`)
  return res.json()
}

export async function fetchLibrary(params?: {
  bpm_min?: number
  bpm_max?: number
  q?: string
}): Promise<Track[]> {
  const sp = new URLSearchParams()
  if (params?.bpm_min != null) sp.set('bpm_min', String(params.bpm_min))
  if (params?.bpm_max != null) sp.set('bpm_max', String(params.bpm_max))
  if (params?.q) sp.set('q', params.q)
  const res = await apiFetch(`${BASE}/api/library?${sp}`)
  return res.json()
}

export async function fetchTrack(id: number): Promise<Track> {
  const res = await apiFetch(`${BASE}/api/tracks/${id}`)
  return res.json()
}

/** ローカルファイルの絶対パスをサーバー経由で取得できるURLに変換
 *  日本語・スペース等を含むパスセグメントを percent-encode する */
export function audioUrl(location: string): string {
  const encoded = location
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  return `${BASE}/local${encoded}`
}
