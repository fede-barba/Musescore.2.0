import { useState } from 'react'
import { SMUFL } from '../music/smufl'
import { KEY_SIGNATURE_LABELS } from '../music/theory'
import {
  CLEF_META,
  CLEF_ORDER,
  DYNAMIC_META,
  type ArticulationType,
  type BarlineType,
  type ClefType,
  type DynamicType,
  type KeySignature,
  type NavigationMarkType,
  type OrnamentType,
  type TimeSignature,
} from '../music/types'

export interface MusicPalettesProps {
  currentKeySig: KeySignature
  currentTimeSig: TimeSignature
  onSetKeySignature: (ks: KeySignature) => void
  onSetTimeSignature: (ts: TimeSignature) => void
  onSetClefChange: (clef: ClefType) => void
  onToggleArticulation: (art: ArticulationType) => void
  onToggleOrnament: (orn: OrnamentType) => void
  onToggleTie: () => void
  onAddSlur: () => void
  onAddDynamic: (dyn: DynamicType) => void
  onAddHairpin: (kind: 'crescendo' | 'diminuendo') => void
  onAddOttava: (kind: '8va' | '8vb') => void
  onAddPedal: () => void
  onSetBarline: (side: 'left' | 'right', type: BarlineType) => void
  onToggleVolta: (num: 1 | 2) => void
  onAddNavigation: (nav: NavigationMarkType) => void
  onAddGraceNote: (slash: boolean) => void
  onPromptLyric: () => void
  onPromptChordSymbol: () => void
  onPromptExpression: () => void
  onAutoFillMeasure: () => void
}

const TIME_SIG_PRESETS: Array<{ label: string; ts: TimeSignature }> = [
  { label: '2/4', ts: { numerator: 2, denominator: 4 } },
  { label: '3/4', ts: { numerator: 3, denominator: 4 } },
  { label: '4/4', ts: { numerator: 4, denominator: 4 } },
  { label: 'C', ts: { numerator: 4, denominator: 4, symbol: 'common' } },
  { label: '¢', ts: { numerator: 2, denominator: 2, symbol: 'cut' } },
  { label: '5/4', ts: { numerator: 5, denominator: 4 } },
  { label: '3/8', ts: { numerator: 3, denominator: 8 } },
  { label: '6/8', ts: { numerator: 6, denominator: 8 } },
  { label: '9/8', ts: { numerator: 9, denominator: 8 } },
  { label: '12/8', ts: { numerator: 12, denominator: 8 } },
]

const KEY_SIG_VALUES: KeySignature[] = [0, 1, 2, 3, 4, 5, 6, 7, -1, -2, -3, -4, -5, -6, -7]

const DYNAMICS_LIST: DynamicType[] = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'fp', 'sfz']

const ARTICULATIONS: Array<{ type: ArticulationType; label: string; glyph: string }> = [
  { type: 'staccato', label: 'Staccato', glyph: SMUFL.articStaccatoAbove },
  { type: 'staccatissimo', label: 'Staccatissimo', glyph: SMUFL.articStaccatissimoAbove },
  { type: 'accent', label: 'Accento', glyph: SMUFL.articAccentAbove },
  { type: 'tenuto', label: 'Tenuto', glyph: SMUFL.articTenutoAbove },
  { type: 'marcato', label: 'Marcato', glyph: SMUFL.articMarcatoAbove },
  { type: 'fermata', label: 'Corona (Fermata)', glyph: SMUFL.fermataAbove },
]

const ORNAMENTS: Array<{ type: OrnamentType; label: string; glyph: string }> = [
  { type: 'trill', label: 'Trillo', glyph: SMUFL.ornamentTrill },
  { type: 'mordent', label: 'Mordente', glyph: SMUFL.ornamentMordent },
  { type: 'invertedMordent', label: 'Mordente sup.', glyph: SMUFL.ornamentShortTrill },
  { type: 'turn', label: 'Gruppetto', glyph: SMUFL.ornamentTurn },
  { type: 'arpeggio', label: 'Arpeggio', glyph: SMUFL.wiggleArpeggiatoUp },
]

export function MusicPalettes(props: MusicPalettesProps) {
  const [openSection, setOpenSection] = useState<string>('key-time')

  const toggle = (id: string) => setOpenSection((prev) => (prev === id ? '' : id))

  return (
    <div className="music-palettes" aria-label="Tavolozze musicali">
      {/* Key & Time Signatures */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('key-time')}>
          <span>Tonalità e Metro</span>
          <span>{openSection === 'key-time' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'key-time' && (
          <div className="palette-body">
            <label className="palette-label">
              Armatura di chiave
              <select
                className="palette-select"
                value={props.currentKeySig}
                onChange={(e) => props.onSetKeySignature(Number(e.target.value) as KeySignature)}
              >
                {KEY_SIG_VALUES.map((ks) => (
                  <option key={ks} value={ks}>
                    {KEY_SIGNATURE_LABELS[ks]}
                  </option>
                ))}
              </select>
            </label>
            <div className="palette-grid-5">
              {TIME_SIG_PRESETS.map((p) => {
                const active =
                  props.currentTimeSig.numerator === p.ts.numerator &&
                  props.currentTimeSig.denominator === p.ts.denominator &&
                  (props.currentTimeSig.symbol ?? '') === (p.ts.symbol ?? '')
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={`palette-chip${active ? ' is-active' : ''}`}
                    onClick={() => props.onSetTimeSignature(p.ts)}
                    title={`Metro ${p.label}`}
                  >
                    {p.label}
                  </button>
                )
              })}
            </div>
            <button
              type="button"
              className="palette-action-btn"
              onClick={props.onAutoFillMeasure}
              title="Completa la battuta selezionata con pause"
            >
              Completa battuta con pause
            </button>
          </div>
        )}
      </div>

      {/* Clefs */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('clefs')}>
          <span>Chiavi (cambio battuta)</span>
          <span>{openSection === 'clefs' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'clefs' && (
          <div className="palette-body palette-grid-4">
            {CLEF_ORDER.map((c) => (
              <button
                key={c}
                type="button"
                className="palette-glyph-btn"
                onClick={() => props.onSetClefChange(c)}
                title={CLEF_META[c].label}
              >
                {CLEF_META[c].glyph}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Articulations & Ornaments */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('articulations')}>
          <span>Articolazioni e Abbellimenti</span>
          <span>{openSection === 'articulations' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'articulations' && (
          <div className="palette-body">
            <div className="palette-grid-4">
              {ARTICULATIONS.map((a) => (
                <button
                  key={a.type}
                  type="button"
                  className="palette-glyph-btn"
                  onClick={() => props.onToggleArticulation(a.type)}
                  title={a.label}
                >
                  {a.glyph}
                </button>
              ))}
              {ORNAMENTS.map((o) => (
                <button
                  key={o.type}
                  type="button"
                  className="palette-glyph-btn"
                  onClick={() => props.onToggleOrnament(o.type)}
                  title={o.label}
                >
                  {o.glyph}
                </button>
              ))}
            </div>
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={() => props.onAddGraceNote(true)}>
                Acciaccatura
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddGraceNote(false)}>
                Appoggiatura
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Dynamics & Lines */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('dynamics')}>
          <span>Dinamiche, Legature e Linee</span>
          <span>{openSection === 'dynamics' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'dynamics' && (
          <div className="palette-body">
            <div className="palette-grid-5">
              {DYNAMICS_LIST.map((d) => (
                <button
                  key={d}
                  type="button"
                  className="palette-glyph-btn is-dyn"
                  onClick={() => props.onAddDynamic(d)}
                  title={DYNAMIC_META[d].label}
                >
                  {DYNAMIC_META[d].glyph}
                </button>
              ))}
            </div>
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={props.onToggleTie} title="Legatura di valore (T)">
                Tie (T)
              </button>
              <button type="button" className="palette-chip" onClick={props.onAddSlur} title="Legatura di fraseggio (S)">
                Slur (S)
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddHairpin('crescendo')}>
                Cresc. &lt;
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddHairpin('diminuendo')}>
                Dim. &gt;
              </button>
            </div>
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={() => props.onAddOttava('8va')}>
                8va
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddOttava('8vb')}>
                8vb
              </button>
              <button type="button" className="palette-chip" onClick={props.onAddPedal}>
                Ped. *
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Repeats, Barlines & Navigation */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('repeats')}>
          <span>Stanghette e Ripetizioni</span>
          <span>{openSection === 'repeats' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'repeats' && (
          <div className="palette-body">
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={() => props.onSetBarline('left', 'repeatStart')}>
                |: Inizio
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onSetBarline('right', 'repeatEnd')}>
                Fine :|
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onSetBarline('right', 'double')}>
                || Doppia
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onSetBarline('right', 'single')}>
                | Singola
              </button>
            </div>
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={() => props.onToggleVolta(1)}>
                1ª volta
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onToggleVolta(2)}>
                2ª volta
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddNavigation('segno')}>
                Segno
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddNavigation('coda')}>
                Coda
              </button>
            </div>
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={() => props.onAddNavigation('dcAlFine')}>
                D.C. al Fine
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddNavigation('dsAlCoda')}>
                D.S. al Coda
              </button>
              <button type="button" className="palette-chip" onClick={() => props.onAddNavigation('fine')}>
                Fine
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Text: Lyrics, Chord Symbols, Expression */}
      <div className="palette-accordion">
        <button type="button" className="palette-header" onClick={() => toggle('text')}>
          <span>Testo, Sigle e Espressione</span>
          <span>{openSection === 'text' ? '▾' : '▸'}</span>
        </button>
        {openSection === 'text' && (
          <div className="palette-body">
            <div className="palette-row">
              <button type="button" className="palette-chip" onClick={props.onPromptLyric}>
                Testo (L)
              </button>
              <button type="button" className="palette-chip" onClick={props.onPromptChordSymbol}>
                Accordo (Ctrl+K)
              </button>
              <button type="button" className="palette-chip" onClick={props.onPromptExpression}>
                Espressione
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
