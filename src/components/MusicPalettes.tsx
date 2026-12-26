import { useMemo, useState } from 'react'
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
import { ChevronDownIcon, CloseIcon, SearchIcon } from './StudioIcons'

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

const SECTION_KEYWORDS: Record<string, string> = {
  'key-time': 'tonalita metro armatura chiave tempo 2/4 3/4 4/4 5/4 3/8 6/8 9/8 12/8 pause completa battuta',
  clefs: 'chiavi chiave violino basso tenore contralto ottava percussioni cambio battuta',
  articulations: 'articolazioni abbellimenti staccato staccatissimo accento tenuto marcato corona fermata trillo mordente gruppetto arpeggio acciaccatura appoggiatura',
  dynamics: 'dinamiche legature linee ppp pp p mp mf f ff fff fp sfz tie slur crescendo diminuendo 8va 8vb ottava pedale',
  repeats: 'stanghette ripetizioni ritornello inizio fine doppia singola volta segno coda dc ds al fine',
  text: 'testo sigle accordi espressione cantato liriche lyric chord',
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

export function MusicPalettes(props: MusicPalettesProps) {
  const [openSection, setOpenSection] = useState<string>('key-time')
  const [search, setSearch] = useState('')

  const q = useMemo(() => normalizeQuery(search), [search])
  const isSearching = q.length > 0

  const sectionMatches = (id: string) => {
    if (!isSearching) return true
    return SECTION_KEYWORDS[id]?.includes(q) ?? false
  }

  const isOpen = (id: string) => (isSearching ? sectionMatches(id) : openSection === id)
  const toggle = (id: string) => setOpenSection((prev) => (prev === id ? '' : id))

  const visibleCount = Object.keys(SECTION_KEYWORDS).filter(sectionMatches).length

  return (
    <div className="music-palettes-wrap" aria-label="Tavolozze musicali">
      <div className="palettes-header-bar">
        <span className="sidebar-title">Tavolozze</span>
        <div className="palette-search-box">
          <SearchIcon size={13} className="palette-search-icon" />
          <input
            type="text"
            className="palette-search-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca simbolo…"
            aria-label="Cerca nelle tavolozze musicali"
          />
          {search && (
            <button
              type="button"
              className="palette-search-clear"
              onClick={() => setSearch('')}
              aria-label="Pulisci ricerca"
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="music-palettes">
        {visibleCount === 0 && (
          <div className="palette-empty-state">
            Nessun elemento per “{search}”
          </div>
        )}

        {/* Key & Time Signatures */}
        {sectionMatches('key-time') && (
          <div className={`palette-accordion${isOpen('key-time') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('key-time')}
              aria-expanded={isOpen('key-time')}
            >
              <span>Tonalità e Metro</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('key-time') && (
              <div className="palette-body">
                <label className="palette-label">
                  <span>Armatura di chiave</span>
                  <div className="palette-select-wrap">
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
                    <ChevronDownIcon size={13} className="palette-select-chevron" />
                  </div>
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
        )}

        {/* Clefs */}
        {sectionMatches('clefs') && (
          <div className={`palette-accordion${isOpen('clefs') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('clefs')}
              aria-expanded={isOpen('clefs')}
            >
              <span>Chiavi (cambio battuta)</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('clefs') && (
              <div className="palette-body palette-grid-4">
                {CLEF_ORDER.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`palette-glyph-btn is-clef${c === 'treble8vb' ? ' is-8vb' : ''}`}
                    onClick={() => props.onSetClefChange(c)}
                    title={CLEF_META[c].label}
                  >
                    <span>{CLEF_META[c].glyph}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Articulations & Ornaments */}
        {sectionMatches('articulations') && (
          <div className={`palette-accordion${isOpen('articulations') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('articulations')}
              aria-expanded={isOpen('articulations')}
            >
              <span>Articolazioni e Abbellimenti</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('articulations') && (
              <div className="palette-body">
                <div className="palette-grid-4">
                  {ARTICULATIONS.map((a) => (
                    <button
                      key={a.type}
                      type="button"
                      className="palette-glyph-btn is-artic"
                      onClick={() => props.onToggleArticulation(a.type)}
                      title={a.label}
                    >
                      <span>{a.glyph}</span>
                    </button>
                  ))}
                  {ORNAMENTS.map((o) => (
                    <button
                      key={o.type}
                      type="button"
                      className="palette-glyph-btn is-orn"
                      onClick={() => props.onToggleOrnament(o.type)}
                      title={o.label}
                    >
                      <span>{o.glyph}</span>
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
        )}

        {/* Dynamics & Lines */}
        {sectionMatches('dynamics') && (
          <div className={`palette-accordion${isOpen('dynamics') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('dynamics')}
              aria-expanded={isOpen('dynamics')}
            >
              <span>Dinamiche, Legature e Linee</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('dynamics') && (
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
                      <span>{DYNAMIC_META[d].glyph}</span>
                    </button>
                  ))}
                </div>
                <div className="palette-grid-2">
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
        )}

        {/* Repeats, Barlines & Navigation */}
        {sectionMatches('repeats') && (
          <div className={`palette-accordion${isOpen('repeats') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('repeats')}
              aria-expanded={isOpen('repeats')}
            >
              <span>Stanghette e Ripetizioni</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('repeats') && (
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
        )}

        {/* Text: Lyrics, Chord Symbols, Expression */}
        {sectionMatches('text') && (
          <div className={`palette-accordion${isOpen('text') ? ' is-open' : ''}`}>
            <button
              type="button"
              className="palette-header"
              onClick={() => toggle('text')}
              aria-expanded={isOpen('text')}
            >
              <span>Testo, Sigle e Espressione</span>
              <ChevronDownIcon size={14} className="palette-chevron" />
            </button>
            {isOpen('text') && (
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
        )}
      </div>
    </div>
  )
}
