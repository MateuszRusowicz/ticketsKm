'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ScanResult } from '@/lib/shared/scan-result'
import { viewForResult } from '@/lib/shared/scan-view'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type EventOption = {
  id: string
  title: string
  startsAt: string
  label: string
}

type Props = {
  adminId: string
  adminName: string
  events: EventOption[]
}

type CameraState = 'off' | 'starting' | 'running' | 'denied' | 'noCamera'

type Counter = { scanned: number; admitted: number }

// ---------------------------------------------------------------------------
// Polish strings (admin area is Polish-only)
// ---------------------------------------------------------------------------

const PL = {
  title: 'Skaner biletów',
  pickEvent: 'Wybierz koncert',
  startCamera: 'Włącz skaner',
  stopCamera: 'Wyłącz skaner',
  cameraDenied: 'Brak dostępu do kamery. Użyj wpisu ręcznego.',
  noCamera: 'Nie znaleziono kamery. Użyj wpisu ręcznego.',
  manualPrompt: 'Wpisz kod ręcznie',
  manualSubmit: 'Sprawdź',
  seeAdmissions: 'Zobacz wpuszczone',
  scanning: 'Skanowanie…',
  noEvents: 'Brak koncertów w pobliskim oknie czasowym.',
  'scan.state.valid.heading': 'Wejście OK',
  'scan.state.valid.body': 'Wpuść.',
  'scan.state.alreadyUsed.heading': 'Już wykorzystany',
  'scan.state.revoked.heading': 'Bilet nieważny',
  'scan.state.revoked.body': 'Zwrócony lub anulowany.',
  'scan.state.wrongEvent.heading': 'Nie na ten koncert',
  'scan.state.notFound.heading': 'Nie znaleziono',
  'scan.state.notFound.body': 'Spróbuj jeszcze raz lub użyj kodu obok QR.',
}

// ---------------------------------------------------------------------------
// Audio helper — three synthesized tones via WebAudio
// ---------------------------------------------------------------------------

function playTone(ctx: AudioContext, tone: 'ok' | 'warn' | 'error') {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.connect(gain)
  gain.connect(ctx.destination)

  if (tone === 'ok') {
    osc.frequency.value = 880
    gain.gain.setValueAtTime(0.3, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.15)
  } else if (tone === 'warn') {
    osc.frequency.value = 440
    gain.gain.setValueAtTime(0.3, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.3)
  } else {
    osc.type = 'sawtooth'
    osc.frequency.value = 220
    gain.gain.setValueAtTime(0.3, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.4)
  }
}

// ---------------------------------------------------------------------------
// Crockford sanitizer for manual entry
// ---------------------------------------------------------------------------

const CROCKFORD_VALID = new Set('0123456789ABCDEFGHJKMNPQRSTVWXYZ'.split(''))

function sanitizeCrockford(raw: string): string {
  return raw
    .toUpperCase()
    .split('')
    .filter((c) => CROCKFORD_VALID.has(c))
    .join('')
}

// ---------------------------------------------------------------------------
// Extract ticket code from a QR scan result
// ---------------------------------------------------------------------------

function extractCode(raw: string): string {
  // If it looks like a URL ending in /t/<code>, extract the last segment
  const match = raw.match(/\/t\/([^/?#]+)$/)
  if (match) return match[1]
  // Otherwise use as-is (bare code)
  return raw.trim()
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ScannerClient({ adminId, adminName, events }: Props) {
  const storageKey = `scan:event:${adminId}`

  const [selectedEventId, setSelectedEventId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    const stored = localStorage.getItem(storageKey)
    if (stored && events.some((e) => e.id === stored)) return stored
    return events.length === 1 ? events[0].id : null
  })

  const [lastResult, setLastResult] = useState<ScanResult | null>(null)
  const [counter, setCounter] = useState<Counter>({ scanned: 0, admitted: 0 })
  const [cameraState, setCameraState] = useState<CameraState>('off')
  const [manualInput, setManualInput] = useState('')
  const [isPosting, setIsPosting] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  // IScannerControls returned by decodeFromStream — has a .stop() method
  const controlsRef = useRef<{ stop: () => void } | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Persist event selection
  useEffect(() => {
    if (selectedEventId) {
      localStorage.setItem(storageKey, selectedEventId)
    }
  }, [selectedEventId, storageKey])

  const post = useCallback(
    async (code: string) => {
      if (!selectedEventId || isPosting) return
      setIsPosting(true)

      try {
        const res = await fetch('/api/admin/scan', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, eventId: selectedEventId }),
        })

        let result: ScanResult
        if (res.status === 429) {
          result = { state: 'NOT_FOUND' } // render red, don't expose rate-limit details
        } else if (!res.ok) {
          result = { state: 'NOT_FOUND' }
        } else {
          result = (await res.json()) as ScanResult
        }

        const view = viewForResult(result, 'pl')

        // Sound + vibration
        if (audioCtxRef.current) {
          playTone(audioCtxRef.current, view.tone)
        }
        if ('vibrate' in navigator) {
          navigator.vibrate(100)
        }

        setLastResult(result)
        setCounter((prev) => ({
          scanned: prev.scanned + 1,
          admitted: prev.admitted + (result.state === 'VALID' ? 1 : 0),
        }))

        // Auto-dismiss after 2.5 s
        if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current)
        dismissTimerRef.current = setTimeout(() => {
          setLastResult(null)
        }, 2500)
      } catch {
        // Network failure — show NOT_FOUND
        setLastResult({ state: 'NOT_FOUND' })
      } finally {
        setIsPosting(false)
      }
    },
    [selectedEventId, isPosting],
  )

  const startCamera = useCallback(async () => {
    // Create AudioContext inside a user gesture so iOS allows it.
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext()
    }

    setCameraState('starting')
    try {
      const { BrowserMultiFormatReader } = await import('@zxing/browser')
      const reader = new BrowserMultiFormatReader()

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      })
      streamRef.current = stream

      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraState('running')

      // Continuous decode loop — returns controls with .stop()
      const controls = await reader.decodeFromStream(stream, videoRef.current!, (result, err) => {
        if (result) {
          const code = extractCode(result.getText())
          post(code)
        }
        // Ignore decode errors — they fire on every frame with no QR
        void err
      })
      controlsRef.current = controls
    } catch (err: unknown) {
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraState('denied')
      } else {
        setCameraState('noCamera')
      }
    }
  }, [post])

  const stopCamera = useCallback(() => {
    if (controlsRef.current) {
      controlsRef.current.stop()
      controlsRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
    setCameraState('off')
  }, [])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopCamera()
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current)
    }
  }, [stopCamera])

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!manualInput.trim()) return
    post(manualInput.trim())
    setManualInput('')
  }

  // ---------------------------------------------------------------------------
  // Result banner
  // ---------------------------------------------------------------------------

  const renderBanner = () => {
    if (!lastResult) return null

    const view = viewForResult(lastResult, 'pl')

    const bgColor =
      view.colour === 'green'
        ? 'var(--color-scanner-green)'
        : view.colour === 'amber'
          ? 'var(--color-scanner-amber)'
          : 'var(--color-scanner-red)'

    let headlineText = ''
    let subtitleText = ''

    switch (lastResult.state) {
      case 'VALID':
        headlineText = PL['scan.state.valid.heading']
        subtitleText = PL['scan.state.valid.body']
        break
      case 'ALREADY_USED':
        headlineText = PL['scan.state.alreadyUsed.heading']
        subtitleText = view.subtitle ?? ''
        break
      case 'REVOKED':
        headlineText = PL['scan.state.revoked.heading']
        subtitleText = PL['scan.state.revoked.body']
        break
      case 'WRONG_EVENT':
        headlineText = PL['scan.state.wrongEvent.heading']
        subtitleText = view.subtitle ?? ''
        break
      case 'NOT_FOUND':
        headlineText = PL['scan.state.notFound.heading']
        subtitleText = PL['scan.state.notFound.body']
        break
    }

    return (
      <div
        role="status"
        aria-live="assertive"
        style={{ backgroundColor: bgColor }}
        className="fixed inset-0 z-50 flex flex-col items-center justify-center text-white"
        onClick={() => setLastResult(null)}
      >
        <p className="text-4xl font-bold">{headlineText}</p>
        {view.holderName && (
          <p className="mt-4 text-2xl font-semibold">{view.holderName}</p>
        )}
        <p className="mt-2 text-lg">{subtitleText}</p>
        <p className="mt-8 text-sm opacity-70">Dotknij, aby zamknąć</p>
      </div>
    )
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------


  return (
    <main className="mx-auto max-w-[480px] px-4 py-8">
      {renderBanner()}

      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-serif text-2xl font-bold">{PL.title}</h1>
        <span className="text-sm text-[var(--color-text-secondary)]">
          {adminName}
        </span>
      </div>

      {/* Counter */}
      <div className="mb-6 rounded border border-[var(--color-border)] p-3 text-center text-sm">
        Zeskanowane: <strong>{counter.scanned}</strong> · Wpuszczone:{' '}
        <strong>{counter.admitted}</strong>
      </div>

      {/* Event picker */}
      <div className="mb-6">
        <label htmlFor="event-select" className="mb-1 block text-sm font-semibold">
          {PL.pickEvent}
        </label>
        {events.length === 0 ? (
          <p className="text-sm text-[var(--color-text-secondary)]">{PL.noEvents}</p>
        ) : (
          <select
            id="event-select"
            className="w-full rounded border border-[var(--color-border-input)] px-3 py-2"
            value={selectedEventId ?? ''}
            onChange={(e) => setSelectedEventId(e.target.value || null)}
          >
            {events.length > 1 && <option value="">— wybierz koncert —</option>}
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* See admissions link */}
      {selectedEventId && (
        <div className="mb-4">
          <a
            href={`/admin/events/${selectedEventId}/scans`}
            className="text-sm text-accent underline"
          >
            {PL.seeAdmissions}
          </a>
        </div>
      )}

      {/* Camera section */}
      <div className="mb-6">
        {cameraState === 'off' && (
          <button
            type="button"
            disabled={!selectedEventId}
            onClick={startCamera}
            className="w-full min-h-[48px] rounded bg-accent px-4 py-3 font-semibold text-white disabled:opacity-40"
          >
            {PL.startCamera}
          </button>
        )}

        {cameraState === 'starting' && (
          <p className="text-center text-sm text-[var(--color-text-secondary)]">
            {PL.scanning}
          </p>
        )}

        {cameraState === 'running' && (
          <div>
                <video
              ref={videoRef}
              className="w-full rounded border border-[var(--color-border)]"
              playsInline
              muted
            />
            <button
              type="button"
              onClick={stopCamera}
              className="mt-2 w-full min-h-[48px] rounded border border-[var(--color-border-strong)] px-4 py-3 text-sm"
            >
              {PL.stopCamera}
            </button>
          </div>
        )}

        {cameraState === 'denied' && (
          <p className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm">
            {PL.cameraDenied}
          </p>
        )}

        {cameraState === 'noCamera' && (
          <p className="rounded border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-sm">
            {PL.noCamera}
          </p>
        )}
      </div>

      {/* Manual entry — always visible */}
      <form onSubmit={handleManualSubmit} className="flex gap-2">
        <input
          type="text"
          inputMode="text"
          aria-label={PL.manualPrompt}
          placeholder={PL.manualPrompt}
          value={manualInput}
          onChange={(e) => setManualInput(sanitizeCrockford(e.target.value))}
          className="flex-1 rounded border border-[var(--color-border-input)] px-3 py-2 font-mono"
          maxLength={26}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
        <button
          type="submit"
          disabled={!manualInput.trim() || !selectedEventId}
          className="min-h-[48px] rounded bg-accent px-4 font-semibold text-white disabled:opacity-40"
        >
          {PL.manualSubmit}
        </button>
      </form>
    </main>
  )
}
