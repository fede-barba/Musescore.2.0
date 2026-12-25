/**
 * Standard Music Font Layout (SMuFL) Unicode codepoints for Bravura.otf.
 */
export const SMUFL = {
  // Clefs
  gClef: '\uE050',
  gClef8vb: '\uE052',
  gClef8va: '\uE053',
  cClef: '\uE05C',
  fClef: '\uE062',
  fClef8vb: '\uE064',
  fClef8va: '\uE065',
  unpitchedPercussionClef1: '\uE069',

  // Time signatures
  timeSig0: '\uE080',
  timeSig1: '\uE081',
  timeSig2: '\uE082',
  timeSig3: '\uE083',
  timeSig4: '\uE084',
  timeSig5: '\uE085',
  timeSig6: '\uE086',
  timeSig7: '\uE087',
  timeSig8: '\uE088',
  timeSig9: '\uE089',
  timeSigCommon: '\uE08A',
  timeSigCutCommon: '\uE08B',

  // Noteheads
  noteheadDoubleWhole: '\uE0A0',
  noteheadWhole: '\uE0A2',
  noteheadHalf: '\uE0A3',
  noteheadBlack: '\uE0A4',
  noteheadXBlack: '\uE0A9',

  // Individual notes (for palettes / tempo)
  noteDoubleWhole: '\uE1D0',
  noteWhole: '\uE1D2',
  noteHalfUp: '\uE1D3',
  noteQuarterUp: '\uE1D5',
  note8thUp: '\uE1D7',
  note16thUp: '\uE1D9',
  note32ndUp: '\uE1DB',
  note64thUp: '\uE1DD',
  augmentationDot: '\uE1E7',

  // Flags
  flag8thUp: '\uE240',
  flag8thDown: '\uE241',
  flag16thUp: '\uE242',
  flag16thDown: '\uE243',
  flag32ndUp: '\uE244',
  flag32ndDown: '\uE245',
  flag64thUp: '\uE246',
  flag64thDown: '\uE247',

  // Accidentals
  accidentalFlat: '\uE260',
  accidentalNatural: '\uE261',
  accidentalSharp: '\uE262',
  accidentalDoubleSharp: '\uE263',
  accidentalDoubleFlat: '\uE264',

  // Rests
  restDoubleWhole: '\uE4E2',
  restWhole: '\uE4E3',
  restHalf: '\uE4E4',
  restQuarter: '\uE4E5',
  rest8th: '\uE4E6',
  rest16th: '\uE4E7',
  rest32nd: '\uE4E8',
  rest64th: '\uE4E9',

  // Articulations
  articAccentAbove: '\uE4A0',
  articAccentBelow: '\uE4A1',
  articStaccatoAbove: '\uE4A2',
  articStaccatoBelow: '\uE4A3',
  articTenutoAbove: '\uE4A4',
  articTenutoBelow: '\uE4A5',
  articStaccatissimoAbove: '\uE4A6',
  articStaccatissimoBelow: '\uE4A7',
  articMarcatoAbove: '\uE4AC',
  articMarcatoBelow: '\uE4AD',

  // Holds & pauses
  fermataAbove: '\uE4C0',
  fermataBelow: '\uE4C1',

  // Dynamics
  dynamicPiano: '\uE520',
  dynamicMezzo: '\uE521',
  dynamicForte: '\uE522',
  dynamicRinforzando: '\uE523',
  dynamicSforzando: '\uE524',
  dynamicPPP: '\uE52A',
  dynamicPP: '\uE52B',
  dynamicMP: '\uE52C',
  dynamicMF: '\uE52D',
  dynamicPF: '\uE52E',
  dynamicFF: '\uE52F',
  dynamicFFF: '\uE530',
  dynamicFP: '\uE534',
  dynamicFZ: '\uE535',
  dynamicSF: '\uE536',
  dynamicSFZ: '\uE539',

  // Ornaments
  ornamentTrill: '\uE566',
  ornamentTurn: '\uE567',
  ornamentShortTrill: '\uE56C',
  ornamentMordent: '\uE56D',
  wiggleArpeggiatoUp: '\uEAA9',

  // Repeats & navigation
  repeatDots: '\uE043',
  segno: '\uE047',
  coda: '\uE048',

  // Keyboard techniques
  keyboardPedalPed: '\uE650',
  keyboardPedalUp: '\uE655',
} as const

export const TIME_SIG_DIGITS: readonly string[] = [
  SMUFL.timeSig0,
  SMUFL.timeSig1,
  SMUFL.timeSig2,
  SMUFL.timeSig3,
  SMUFL.timeSig4,
  SMUFL.timeSig5,
  SMUFL.timeSig6,
  SMUFL.timeSig7,
  SMUFL.timeSig8,
  SMUFL.timeSig9,
]

export function numberToTimeSigGlyphs(n: number): string {
  return String(Math.max(0, Math.floor(n)))
    .split('')
    .map((ch) => TIME_SIG_DIGITS[Number(ch)] ?? ch)
    .join('')
}
