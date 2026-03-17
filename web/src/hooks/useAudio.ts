import { useRef, useCallback, useEffect, useState } from 'react'
import { audioUrl } from '../api'

export interface DeckState {
  trackId: number
  seekSec: number
  playbackRate: number
}

const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()

interface AudioGraph {
  el: HTMLAudioElement
  src: MediaElementAudioSourceNode
  gain: GainNode
  eqLow: BiquadFilterNode
  eqMid: BiquadFilterNode
  eqHigh: BiquadFilterNode
}

function createAudioGraph(): AudioGraph {
  const el = new Audio()
  // Preserve pitch when playback rate differs from 1.0 (pitch-shift-free speed change)
  el.preservesPitch = true
  ;(el as any).mozPreservesPitch = true // Firefox fallback
  const gain = ctx.createGain()
  const src = ctx.createMediaElementSource(el)
  const eqLow = ctx.createBiquadFilter()
  eqLow.type = 'lowshelf'
  eqLow.frequency.value = 250
  const eqMid = ctx.createBiquadFilter()
  eqMid.type = 'peaking'
  eqMid.frequency.value = 1000
  eqMid.Q.value = 1.0
  const eqHigh = ctx.createBiquadFilter()
  eqHigh.type = 'highshelf'
  eqHigh.frequency.value = 8000
  src.connect(eqLow)
  eqLow.connect(eqMid)
  eqMid.connect(eqHigh)
  eqHigh.connect(gain)
  gain.connect(ctx.destination)
  return { el, src, gain, eqLow, eqMid, eqHigh }
}

/**
 * Single-deck audio hook using HTMLAudioElement + createMediaElementSource.
 * Supports all formats the browser natively decodes (MP3, AAC, FLAC, AIFF …).
 * Gain is controlled via WebAudio GainNode so crossfade still works.
 */
export function useDeckAudio(location: string | undefined) {
  // Lazy init: create audio graph exactly once (avoids Strict Mode double-effect issue)
  const graphRef = useRef<AudioGraph | null>(null)
  if (graphRef.current === null) {
    graphRef.current = createAudioGraph()
  }
  const { el, gain, eqLow, eqMid, eqHigh } = graphRef.current

  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // When location changes, update src and reload
  useEffect(() => {
    el.pause()
    setError(null)
    if (location) {
      el.src = audioUrl(location)
      el.load()
    } else {
      el.src = ''
    }
  }, [location]) // eslint-disable-line react-hooks/exhaustive-deps

  const play = useCallback(
    async (offsetSec: number, playbackRate = 1.0, gainValue = 1.0) => {
      if (!location) return
      // Unlock AudioContext on first user gesture
      if (ctx.state === 'suspended') await ctx.resume()
      gain.gain.value = gainValue
      el.playbackRate = playbackRate
      el.currentTime = offsetSec
      setIsLoading(true)
      setError(null)
      try {
        await el.play()
      } catch (e) {
        console.error('[useAudio] play failed:', e)
        setError(String(e))
      } finally {
        setIsLoading(false)
      }
    },
    [location], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const stop = useCallback(() => {
    el.pause()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setGain = useCallback((value: number, rampSec = 0) => {
    if (rampSec > 0) {
      gain.gain.linearRampToValueAtTime(value, ctx.currentTime + rampSec)
    } else {
      gain.gain.value = value
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const currentTimeSec = useCallback(() => {
    return el.currentTime
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const seekTo = useCallback((sec: number) => {
    el.currentTime = sec
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setPlaybackRate = useCallback((rate: number) => {
    el.playbackRate = rate
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const setEqGain = useCallback((band: 'low' | 'mid' | 'high', db: number) => {
    const node = band === 'low' ? eqLow : band === 'mid' ? eqMid : eqHigh
    node.gain.value = db
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    play,
    stop,
    setGain,
    currentTimeSec,
    seekTo,
    setPlaybackRate,
    setEqGain,
    gainNode: gain,
    isLoading,
    error,
  }
}

/**
 * Cross-fade: play A from aOffset, B from bOffset, ramp A→0 B→0→1 over fadeSec
 */
export function crossfadePlay(
  deckA: {
    play: (off: number, rate: number, gain: number) => void
    setGain: (v: number, ramp: number) => void
  },
  deckB: {
    play: (off: number, rate: number, gain: number) => void
    setGain: (v: number, ramp: number) => void
  },
  aOffset: number,
  bOffset: number,
  aRate: number,
  bRate: number,
  fadeSec: number,
) {
  deckA.play(aOffset, aRate, 1.0)
  deckB.play(bOffset, bRate, 0.0)
  deckA.setGain(0, fadeSec)
  deckB.setGain(1, fadeSec)
}
