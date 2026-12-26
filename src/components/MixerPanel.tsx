import type { CSSProperties } from 'react'
import { GM_INSTRUMENTS, type Voice } from '../music/types'
import type { MidiDeviceInfo } from '../music/midiInput'
import {
  ChevronDownIcon,
  CloseIcon,
  CountInIcon,
  LoopIcon,
  MetronomeIcon,
  MidiIcon,
  MixerIcon,
} from './StudioIcons'

export interface MixerPanelProps {
  open: boolean
  onClose: () => void
  voices: Voice[]
  onUpdateVoice: (voiceId: string, patch: Partial<Voice>) => void
  metronome: boolean
  onToggleMetronome: () => void
  countIn: boolean
  onToggleCountIn: () => void
  loop: boolean
  onToggleLoop: () => void
  midiSupported: boolean
  midiConnected: boolean
  midiDevices: MidiDeviceInfo[]
  onToggleMidi: () => void
}

export function MixerPanel({
  open,
  onClose,
  voices,
  onUpdateVoice,
  metronome,
  onToggleMetronome,
  countIn,
  onToggleCountIn,
  loop,
  onToggleLoop,
  midiSupported,
  midiConnected,
  midiDevices,
  onToggleMidi,
}: MixerPanelProps) {
  if (!open) return null

  return (
    <div className="mixer-panel" role="dialog" aria-label="Mixer e Audio">
      <div className="mixer-header">
        <div className="mixer-title-wrap">
          <span className="mixer-title-icon" aria-hidden="true">
            <MixerIcon size={15} />
          </span>
          <div>
            <strong className="mixer-title">Mixer Audio &amp; MIDI</strong>
            <span className="mixer-subtitle">SoundFont Offline</span>
          </div>
        </div>
        <button
          type="button"
          className="studio-icon-btn"
          onClick={onClose}
          aria-label="Chiudi mixer"
        >
          <CloseIcon size={15} />
        </button>
      </div>

      <div className="mixer-transport-row">
        <button
          type="button"
          className={`studio-btn is-pill${metronome ? ' is-active' : ''}`}
          onClick={onToggleMetronome}
          aria-pressed={metronome}
        >
          <MetronomeIcon size={13} />
          <span>Metronomo</span>
        </button>
        <button
          type="button"
          className={`studio-btn is-pill${countIn ? ' is-active' : ''}`}
          onClick={onToggleCountIn}
          aria-pressed={countIn}
        >
          <CountInIcon size={13} />
          <span>Count-in</span>
        </button>
        <button
          type="button"
          className={`studio-btn is-pill${loop ? ' is-active' : ''}`}
          onClick={onToggleLoop}
          aria-pressed={loop}
        >
          <LoopIcon size={13} />
          <span>Loop</span>
        </button>
        {midiSupported && (
          <button
            type="button"
            className={`studio-btn is-pill${midiConnected ? ' is-active' : ''}`}
            onClick={onToggleMidi}
            title="Collega tastiera MIDI per inserimento note/accordi"
            aria-pressed={midiConnected}
          >
            <MidiIcon size={13} />
            <span>{midiConnected ? `MIDI (${midiDevices.length})` : 'MIDI'}</span>
          </button>
        )}
      </div>

      <div className="mixer-channels">
        {voices.map((v, idx) => {
          const vol = v.volume ?? 0.85
          const pan = v.pan ?? 0
          const volPct = `${Math.round(vol * 100)}%`
          const panPct = `${Math.round(((pan + 1) / 2) * 100)}%`

          return (
            <div key={v.id} className="mixer-channel">
              <div className="mixer-channel-top">
                <span className="mixer-voice-name">
                  {v.name?.trim() || `Voce ${idx + 1}`}
                </span>
                <div className="mixer-ms-btns">
                  <button
                    type="button"
                    className={`mixer-ms-btn${v.muted ? ' is-muted' : ''}`}
                    onClick={() => onUpdateVoice(v.id, { muted: !v.muted })}
                    title="Mute"
                    aria-pressed={Boolean(v.muted)}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`mixer-ms-btn${v.solo ? ' is-solo' : ''}`}
                    onClick={() => onUpdateVoice(v.id, { solo: !v.solo })}
                    title="Solo"
                    aria-pressed={Boolean(v.solo)}
                  >
                    S
                  </button>
                </div>
              </div>

              <div className="palette-select-wrap">
                <select
                  className="palette-select"
                  value={v.isPercussion ? 128 : (v.instrumentProgram ?? 0)}
                  onChange={(e) => {
                    const prog = Number(e.target.value)
                    const inst = GM_INSTRUMENTS.find((g) => g.program === prog)
                    onUpdateVoice(v.id, {
                      instrumentProgram: prog === 128 ? 0 : prog,
                      isPercussion: Boolean(inst?.isPercussion),
                      transposeSemitones: inst?.defaultTranspose ?? 0,
                      clef: inst?.isPercussion ? 'percussion' : v.clef,
                    })
                  }}
                  aria-label={`Strumento per ${v.name || `Voce ${idx + 1}`}`}
                >
                  {GM_INSTRUMENTS.map((g) => (
                    <option key={g.program} value={g.program}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon size={13} className="palette-select-chevron" />
              </div>

              <div className="mixer-sliders">
                <label className="mixer-slider-field">
                  <span className="mixer-slider-meta">
                    <span>Vol</span>
                    <strong>{Math.round(vol * 100)}%</strong>
                  </span>
                  <input
                    type="range"
                    className="studio-range"
                    style={{ '--range-pct': volPct } as CSSProperties}
                    min={0}
                    max={1}
                    step={0.02}
                    value={vol}
                    onChange={(e) => onUpdateVoice(v.id, { volume: Number(e.target.value) })}
                  />
                </label>

                <label className="mixer-slider-field">
                  <span className="mixer-slider-meta">
                    <span>Pan</span>
                    <strong>{pan === 0 ? 'C' : pan > 0 ? `R${Math.round(pan * 100)}` : `L${Math.round(Math.abs(pan) * 100)}`}</strong>
                  </span>
                  <input
                    type="range"
                    className="studio-range"
                    style={{ '--range-pct': panPct } as CSSProperties}
                    min={-1}
                    max={1}
                    step={0.05}
                    value={pan}
                    onChange={(e) => onUpdateVoice(v.id, { pan: Number(e.target.value) })}
                  />
                </label>

                <label className="mixer-slider-field is-transpose">
                  <span className="mixer-slider-meta">
                    <span>Trasp.</span>
                  </span>
                  <input
                    type="number"
                    min={-24}
                    max={24}
                    value={v.transposeSemitones ?? 0}
                    onChange={(e) =>
                      onUpdateVoice(v.id, { transposeSemitones: Number(e.target.value) || 0 })
                    }
                    className="mixer-transpose-input"
                  />
                </label>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
