import { CLEF_META, MAX_STEP, MIN_STEP, type Accidental, type ClefType, type KeySignature } from './types'
import { getKeySignatureAlterMap, DIATONIC_TO_SEMITONE, semitonesToAccidental } from './theory'

export interface MidiDeviceInfo {
  id: string
  name: string
  manufacturer: string
}

export interface MidiChordCallbackPayload {
  midiNotes: number[]
  velocity: number
}

/**
 * Converts an incoming MIDI note number into the closest staff step & accidental
 * for a given clef and key signature.
 */
export function midiToStaffPitch(
  midi: number,
  clef: ClefType,
  keySignature: KeySignature = 0,
): { step: number; accidental: Accidental | null } {
  const adjustedMidi = midi - CLEF_META[clef].octaveShiftSemitones
  const pitchClass = ((adjustedMidi % 12) + 12) % 12
  const octave = Math.floor(adjustedMidi / 12) - 1
  const keyMap = getKeySignatureAlterMap(keySignature)

  // Prefer diatonic degree that requires no accidental in current key
  for (let deg = 0; deg < 7; deg++) {
    if ((DIATONIC_TO_SEMITONE[deg] + keyMap[deg] + 12) % 12 === pitchClass) {
      const diatonic = octave * 7 + deg
      return {
        step: Math.max(MIN_STEP, Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic)),
        accidental: null,
      }
    }
  }

  const preferFlats = keySignature < 0
  const sharpMap: Array<[number, number]> = [
    [0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0],
    [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0],
  ]
  const flatMap: Array<[number, number]> = [
    [0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0],
    [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0],
  ]
  const [deg, alter] = (preferFlats ? flatMap : sharpMap)[pitchClass]
  const diatonic = octave * 7 + deg
  const acc =
    alter === keyMap[deg]
      ? null
      : alter === 0
        ? 'natural'
        : semitonesToAccidental(alter)

  return {
    step: Math.max(MIN_STEP, Math.min(MAX_STEP, diatonic - CLEF_META[clef].middleLineDiatonic)),
    accidental: acc,
  }
}

export class WebMidiManager {
  private access: MIDIAccess | null = null
  private chordBuffer: number[] = []
  private chordVel = 0.75
  private chordTimer: number | null = null
  private onChord: ((payload: MidiChordCallbackPayload) => void) | null = null
  private onDevicesChange: ((devices: MidiDeviceInfo[]) => void) | null = null

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
  }

  async connect(
    onChord: (payload: MidiChordCallbackPayload) => void,
    onDevicesChange?: (devices: MidiDeviceInfo[]) => void,
  ): Promise<MidiDeviceInfo[]> {
    this.onChord = onChord
    this.onDevicesChange = onDevicesChange ?? null
    if (!WebMidiManager.isSupported()) return []

    this.access = await navigator.requestMIDIAccess()
    this.bindInputs()
    this.access.onstatechange = () => {
      this.bindInputs()
      this.onDevicesChange?.(this.getDevices())
    }
    return this.getDevices()
  }

  getDevices(): MidiDeviceInfo[] {
    if (!this.access) return []
    const out: MidiDeviceInfo[] = []
    this.access.inputs.forEach((input) => {
      out.push({
        id: input.id,
        name: input.name || 'Dispositivo MIDI',
        manufacturer: input.manufacturer || '',
      })
    })
    return out
  }

  private bindInputs(): void {
    if (!this.access) return
    this.access.inputs.forEach((input) => {
      input.onmidimessage = (ev: MIDIMessageEvent) => {
        const data = ev.data
        if (!data || data.length < 3) return
        const status = data[0] & 0xf0
        const note = data[1]
        const velocity = data[2]
        // Note On with velocity > 0
        if (status === 0x90 && velocity > 0) {
          this.chordBuffer.push(note)
          this.chordVel = velocity / 127
          if (this.chordTimer !== null) window.clearTimeout(this.chordTimer)
          // 45ms window groups simultaneous keys into a single chord
          this.chordTimer = window.setTimeout(() => {
            const notes = Array.from(new Set(this.chordBuffer)).sort((a, b) => a - b)
            this.chordBuffer = []
            this.chordTimer = null
            if (notes.length > 0) {
              this.onChord?.({ midiNotes: notes, velocity: this.chordVel })
            }
          }, 45)
        }
      }
    })
  }

  disconnect(): void {
    if (this.chordTimer !== null) {
      window.clearTimeout(this.chordTimer)
      this.chordTimer = null
    }
    if (this.access) {
      this.access.inputs.forEach((input) => {
        input.onmidimessage = null
      })
      this.access.onstatechange = null
    }
    this.access = null
    this.onChord = null
  }
}
