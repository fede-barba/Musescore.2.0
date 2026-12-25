import { GM_INSTRUMENTS, type Voice } from '../music/types'
import type { MidiDeviceInfo } from '../music/midiInput'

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
        <strong>Mixer Audio &amp; MIDI (SoundFont Offline)</strong>
        <button type="button" className="studio-icon-btn" onClick={onClose} aria-label="Chiudi mixer">
          ×
        </button>
      </div>

      <div className="mixer-transport-row">
        <button
          type="button"
          className={`studio-btn${metronome ? ' is-active' : ''}`}
          onClick={onToggleMetronome}
        >
          Metronomo
        </button>
        <button
          type="button"
          className={`studio-btn${countIn ? ' is-active' : ''}`}
          onClick={onToggleCountIn}
        >
          Count-in
        </button>
        <button
          type="button"
          className={`studio-btn${loop ? ' is-active' : ''}`}
          onClick={onToggleLoop}
        >
          Loop
        </button>
        {midiSupported && (
          <button
            type="button"
            className={`studio-btn${midiConnected ? ' is-active' : ''}`}
            onClick={onToggleMidi}
            title="Collega tastiera MIDI per inserimento note/accordi"
          >
            {midiConnected
              ? `MIDI (${midiDevices.length})`
              : 'Collega MIDI'}
          </button>
        )}
      </div>

      <div className="mixer-channels">
        {voices.map((v) => (
          <div key={v.id} className="mixer-channel">
            <div className="mixer-channel-top">
              <span className="mixer-voice-name">{v.name}</span>
              <div className="mixer-ms-btns">
                <button
                  type="button"
                  className={`mixer-ms-btn${v.muted ? ' is-muted' : ''}`}
                  onClick={() => onUpdateVoice(v.id, { muted: !v.muted })}
                  title="Mute"
                >
                  M
                </button>
                <button
                  type="button"
                  className={`mixer-ms-btn${v.solo ? ' is-solo' : ''}`}
                  onClick={() => onUpdateVoice(v.id, { solo: !v.solo })}
                  title="Solo"
                >
                  S
                </button>
              </div>
            </div>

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
              aria-label={`Strumento per ${v.name}`}
            >
              {GM_INSTRUMENTS.map((g) => (
                <option key={g.program} value={g.program}>
                  {g.name}
                </option>
              ))}
            </select>

            <div className="mixer-sliders">
              <label>
                Vol {Math.round((v.volume ?? 0.85) * 100)}%
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={v.volume ?? 0.85}
                  onChange={(e) => onUpdateVoice(v.id, { volume: Number(e.target.value) })}
                />
              </label>
              <label>
                Pan {Math.round((v.pan ?? 0) * 100)}
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.05}
                  value={v.pan ?? 0}
                  onChange={(e) => onUpdateVoice(v.id, { pan: Number(e.target.value) })}
                />
              </label>
              <label>
                Trasp. ({v.transposeSemitones ?? 0} st)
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
        ))}
      </div>
    </div>
  )
}
