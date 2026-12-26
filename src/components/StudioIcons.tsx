import type { Accidental, Duration } from '../music/types'

interface IconProps {
  size?: number
  className?: string
}

/* ============================================================================
   Custom Musical Notation SVGs (24x24 optically centered, zero clipping)
   ============================================================================ */

interface NoteDurationIconProps extends IconProps {
  duration: Duration
  rest?: boolean
}

function FlagPath({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  const dx1 = 2.4 * scale
  const dy1 = 1.15 * scale
  const dx2 = 5.3 * scale
  const dy2 = 2.6 * scale
  const dx3 = 4.8 * scale
  const dy3 = 5.8 * scale
  const dx4 = 3.6 * scale
  const dy4 = 6.9 * scale
  const dx5 = 4.1 * scale
  const dy5 = 4.6 * scale
  const dx6 = 2.1 * scale
  const dy6 = 3.1 * scale
  const dyEnd = 2.35 * scale

  return (
    <path
      d={`M ${x} ${y} C ${x + dx1} ${y + dy1}, ${x + dx2} ${y + dy2}, ${x + dx3} ${y + dy3} C ${x + dx3 - 0.3} ${y + dy3 + 0.6}, ${x + dx4} ${y + dy4}, ${x + dx4 - 0.5} ${y + dy4} C ${x + dx5} ${y + dy5}, ${x + dx6} ${y + dy6}, ${x} ${y + dyEnd} Z`}
      fill="currentColor"
    />
  )
}

function RestDotFlag({
  cx,
  cy,
  stemX,
  stemY,
}: {
  cx: number
  cy: number
  stemX: number
  stemY: number
}) {
  return (
    <>
      <circle cx={cx} cy={cy} r="1.45" fill="currentColor" />
      <path
        d={`M ${cx + 0.6} ${cy + 0.9} Q ${(cx + stemX) / 2 + 0.8} ${cy + 1.4}, ${stemX} ${stemY}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </>
  )
}

export function NoteDurationIcon({
  duration,
  rest = false,
  size = 20,
  className,
}: NoteDurationIconProps) {
  if (rest) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        aria-hidden="true"
      >
        {duration === 'breve' && (
          <>
            <line x1="4" y1="9" x2="20" y2="9" stroke="currentColor" strokeWidth="1.2" opacity="0.45" strokeLinecap="round" />
            <line x1="4" y1="15" x2="20" y2="15" stroke="currentColor" strokeWidth="1.2" opacity="0.45" strokeLinecap="round" />
            <rect x="8.8" y="9" width="6.4" height="6" rx="0.8" fill="currentColor" />
          </>
        )}

        {duration === 'whole' && (
          <>
            <line x1="4" y1="10" x2="20" y2="10" stroke="currentColor" strokeWidth="1.35" opacity="0.55" strokeLinecap="round" />
            <rect x="7.5" y="10" width="9" height="4.2" rx="0.9" fill="currentColor" />
          </>
        )}

        {duration === 'half' && (
          <>
            <line x1="4" y1="14.5" x2="20" y2="14.5" stroke="currentColor" strokeWidth="1.35" opacity="0.55" strokeLinecap="round" />
            <rect x="7.5" y="10.3" width="9" height="4.2" rx="0.9" fill="currentColor" />
          </>
        )}

        {duration === 'quarter' && (
          <path
            d="M 10.6 4.6 L 14.3 9.1 C 14.7 9.6 14.6 10.2 14.1 10.6 L 11.4 12.6 C 10.9 13 10.9 13.7 11.4 14.2 L 14.3 17.2 C 12.8 16.5 10.9 16.7 10.5 17.8 C 10.2 18.7 11.1 19.6 12.4 20.1 C 10.1 20 8.5 18.6 8.8 17 C 9.1 15.6 10.6 15.1 11.9 15.4 L 9.5 12.8 C 9 12.3 9.1 11.6 9.6 11.1 L 12.2 9.2 C 12.6 8.9 12.6 8.3 12.2 7.8 L 9.8 5.2 Z"
            fill="currentColor"
          />
        )}

        {duration === 'eighth' && (
          <>
            <RestDotFlag cx={9.4} cy={8.2} stemX={14.5} stemY={7.2} />
            <line x1="14.8" y1="6.8" x2="11.1" y2="19.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </>
        )}

        {duration === 'sixteenth' && (
          <>
            <RestDotFlag cx={9.8} cy={6.8} stemX={14.7} stemY={5.9} />
            <RestDotFlag cx={8.9} cy={11.1} stemX={13.7} stemY={10.2} />
            <line x1="15.0" y1="5.5" x2="10.6" y2="19.6" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          </>
        )}

        {duration === 'thirtySecond' && (
          <>
            <RestDotFlag cx={10.3} cy={5.5} stemX={15.1} stemY={4.7} />
            <RestDotFlag cx={9.4} cy={9.3} stemX={14.1} stemY={8.5} />
            <RestDotFlag cx={8.5} cy={13.1} stemX={13.1} stemY={12.3} />
            <line x1="15.4" y1="4.4" x2="10.3" y2="20.1" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </>
        )}

        {duration === 'sixtyFourth' && (
          <>
            <RestDotFlag cx={10.8} cy={4.6} stemX={15.4} stemY={3.9} />
            <RestDotFlag cx={10.0} cy={7.9} stemX={14.5} stemY={7.2} />
            <RestDotFlag cx={9.2} cy={11.2} stemX={13.6} stemY={10.5} />
            <RestDotFlag cx={8.4} cy={14.5} stemX={12.7} stemY={13.8} />
            <line x1="15.7" y1="3.6" x2="10.1" y2="20.6" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          </>
        )}
      </svg>
    )
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {duration === 'breve' && (
        <>
          <line x1="4.4" y1="7.8" x2="4.4" y2="16.2" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          <line x1="6.4" y1="7.8" x2="6.4" y2="16.2" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          <line x1="17.6" y1="7.8" x2="17.6" y2="16.2" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          <line x1="19.6" y1="7.8" x2="19.6" y2="16.2" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
          <ellipse cx="12" cy="12" rx="3.9" ry="3.1" stroke="currentColor" strokeWidth="2.0" />
        </>
      )}

      {duration === 'whole' && (
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 8.2C15.2 8.2 17.6 9.85 17.6 12C17.6 14.15 15.2 15.8 12 15.8C8.8 15.8 6.4 14.15 6.4 12C6.4 9.85 8.8 8.2 12 8.2ZM11.55 9.65C10.15 10.05 9.55 11.45 10.2 12.75C10.85 14.05 12.45 14.65 13.45 14.35C14.85 13.95 15.45 12.55 14.8 11.25C14.15 9.95 12.55 9.35 11.55 9.65Z"
          fill="currentColor"
        />
      )}

      {duration === 'half' && (
        <>
          <ellipse
            cx="9.8"
            cy="17.3"
            rx="3.7"
            ry="2.55"
            transform="rotate(-24 9.8 17.3)"
            stroke="currentColor"
            strokeWidth="1.95"
          />
          <line x1="13.05" y1="16.2" x2="13.05" y2="4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}

      {duration === 'quarter' && (
        <>
          <ellipse
            cx="9.8"
            cy="17.4"
            rx="3.9"
            ry="2.75"
            transform="rotate(-24 9.8 17.4)"
            fill="currentColor"
          />
          <line x1="13.1" y1="16.4" x2="13.1" y2="4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )}

      {duration === 'eighth' && (
        <>
          <ellipse
            cx="8.6"
            cy="17.6"
            rx="3.7"
            ry="2.6"
            transform="rotate(-24 8.6 17.6)"
            fill="currentColor"
          />
          <line x1="11.75" y1="16.6" x2="11.75" y2="4.0" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <FlagPath x={12.0} y={3.8} scale={1.1} />
        </>
      )}

      {duration === 'sixteenth' && (
        <>
          <ellipse
            cx="8.4"
            cy="17.9"
            rx="3.55"
            ry="2.5"
            transform="rotate(-24 8.4 17.9)"
            fill="currentColor"
          />
          <line x1="11.45" y1="17.0" x2="11.45" y2="3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <FlagPath x={11.7} y={3.4} scale={1.0} />
          <FlagPath x={11.7} y={7.2} scale={1.0} />
        </>
      )}

      {duration === 'thirtySecond' && (
        <>
          <ellipse
            cx="8.3"
            cy="18.3"
            rx="3.45"
            ry="2.4"
            transform="rotate(-24 8.3 18.3)"
            fill="currentColor"
          />
          <line x1="11.25" y1="17.4" x2="11.25" y2="2.9" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          <FlagPath x={11.5} y={2.8} scale={0.92} />
          <FlagPath x={11.5} y={6.1} scale={0.92} />
          <FlagPath x={11.5} y={9.4} scale={0.92} />
        </>
      )}

      {duration === 'sixtyFourth' && (
        <>
          <ellipse
            cx="8.2"
            cy="18.7"
            rx="3.3"
            ry="2.3"
            transform="rotate(-24 8.2 18.7)"
            fill="currentColor"
          />
          <line x1="11.05" y1="17.8" x2="11.05" y2="2.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <FlagPath x={11.3} y={2.2} scale={0.85} />
          <FlagPath x={11.3} y={5.1} scale={0.85} />
          <FlagPath x={11.3} y={8.0} scale={0.85} />
          <FlagPath x={11.3} y={10.9} scale={0.85} />
        </>
      )}
    </svg>
  )
}

export function AccidentalIcon({
  accidental,
  size = 18,
  className,
}: IconProps & { accidental: Accidental }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {accidental === 'sharp' && (
        <>
          <line x1="9.3" y1="4.5" x2="9.3" y2="20.2" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
          <line x1="14.7" y1="3.8" x2="14.7" y2="19.5" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" />
          <line x1="6.4" y1="10.4" x2="17.6" y2="8.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          <line x1="6.4" y1="16.0" x2="17.6" y2="13.8" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        </>
      )}

      {accidental === 'flat' && (
        <path
          d="M 9.2 4.2 L 9.2 19.2 C 12.2 17.6 15.6 15.4 15.6 12.8 C 15.6 11.1 14.3 10.2 12.8 10.5 C 11.3 10.8 10.1 11.8 9.2 12.9"
          stroke="currentColor"
          strokeWidth="1.85"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}

      {accidental === 'doubleFlat' && (
        <>
          <path
            d="M 6.0 4.6 L 6.0 18.8 C 8.4 17.5 11.0 15.6 11.0 13.4 C 11.0 12.0 10.0 11.2 8.8 11.5 C 7.6 11.8 6.7 12.6 6.0 13.5"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M 13.0 4.6 L 13.0 18.8 C 15.4 17.5 18.0 15.6 18.0 13.4 C 18.0 12.0 17.0 11.2 15.8 11.5 C 14.6 11.8 13.7 12.6 13.0 13.5"
            stroke="currentColor"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}

      {accidental === 'natural' && (
        <>
          <line x1="9.2" y1="4.2" x2="9.2" y2="15.8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          <line x1="14.8" y1="8.2" x2="14.8" y2="19.8" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" />
          <line x1="9.2" y1="9.6" x2="14.8" y2="8.2" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
          <line x1="9.2" y1="15.8" x2="14.8" y2="14.4" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
        </>
      )}

      {accidental === 'doubleSharp' && (
        <>
          <line x1="7.5" y1="7.5" x2="16.5" y2="16.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <line x1="16.5" y1="7.5" x2="7.5" y2="16.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          <rect x="6.2" y="6.2" width="2.8" height="2.8" rx="0.6" fill="currentColor" />
          <rect x="15.0" y="6.2" width="2.8" height="2.8" rx="0.6" fill="currentColor" />
          <rect x="6.2" y="15.0" width="2.8" height="2.8" rx="0.6" fill="currentColor" />
          <rect x="15.0" y="15.0" width="2.8" height="2.8" rx="0.6" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

export function AugmentationDotIcon({
  count,
  size = 18,
  className,
}: IconProps & { count: 1 | 2 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {count === 1 ? (
        <circle cx="12" cy="12" r="2.75" fill="currentColor" />
      ) : (
        <>
          <circle cx="8.2" cy="12" r="2.4" fill="currentColor" />
          <circle cx="15.8" cy="12" r="2.4" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

/* ============================================================================
   Unified Studio UI Icons (rounded strokes, crisp 24x24 grid)
   ============================================================================ */

export function MusicBrandIcon({ size = 20, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

export function SidebarIcon({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3.5" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </svg>
  )
}

export function FolderIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9.6a2 2 0 0 1 1.5.68l1.2 1.32H18.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-10Z" />
    </svg>
  )
}

export function ChevronDownIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  )
}

export function UndoIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

export function RedoIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </svg>
  )
}

export function PlayIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M7.5 5.4c0-1.08 1.18-1.74 2.1-1.18l10.2 6.6a1.38 1.38 0 0 1 0 2.36l-10.2 6.6c-.92.56-2.1-.1-2.1-1.18V5.4Z" />
    </svg>
  )
}

export function StopIcon({ size = 13, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="5.5" y="5.5" width="13" height="13" rx="3" />
    </svg>
  )
}

export function MixerIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <line x1="4" y1="21" x2="4" y2="14" />
      <line x1="4" y1="10" x2="4" y2="3" />
      <line x1="12" y1="21" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12" y2="3" />
      <line x1="20" y1="21" x2="20" y2="16" />
      <line x1="20" y1="12" x2="20" y2="3" />
      <circle cx="4" cy="12" r="2" />
      <circle cx="12" cy="10" r="2" />
      <circle cx="20" cy="14" r="2" />
    </svg>
  )
}

export function PagePlusIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14.5 3H7a2.5 2.5 0 0 0-2.5 2.5v13A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5V8L14.5 3Z" />
      <path d="M12 11v6M9 14h6" />
    </svg>
  )
}

export function PageMinusIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14.5 3H7a2.5 2.5 0 0 0-2.5 2.5v13A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5V8L14.5 3Z" />
      <path d="M9 14h6" />
    </svg>
  )
}

export function MinusIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className={className} aria-hidden="true">
      <line x1="6" y1="12" x2="18" y2="12" />
    </svg>
  )
}

export function PlusIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" className={className} aria-hidden="true">
      <line x1="12" y1="6" x2="12" y2="18" />
      <line x1="6" y1="12" x2="18" y2="12" />
    </svg>
  )
}

export function SparklesIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3l1.85 5.6a2 2 0 0 0 1.28 1.28L20.7 11.7l-5.57 1.85a2 2 0 0 0-1.28 1.28L12 20.4l-1.85-5.57a2 2 0 0 0-1.28-1.28L3.3 11.7l5.57-1.82a2 2 0 0 0 1.28-1.28L12 3Z" />
    </svg>
  )
}

export function NoteInputIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  )
}

export function TrashIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
      <path d="M18.5 6l-.8 13a2 2 0 0 1-2 1.88H8.3a2 2 0 0 1-2-1.88L5.5 6" />
    </svg>
  )
}

export function SearchIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

export function CloseIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function MetronomeIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 20h12L14.8 4.6a1.6 1.6 0 0 0-1.56-1.25h-2.48a1.6 1.6 0 0 0-1.56 1.25L6 20Z" />
      <path d="m12 16 5.5-7.5" />
      <circle cx="12" cy="16" r="1.4" fill="currentColor" />
    </svg>
  )
}

export function LoopIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </svg>
  )
}

export function CountInIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 1.8" />
      <path d="M9.5 3h5" />
    </svg>
  )
}

export function MidiIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <line x1="8" y1="5" x2="8" y2="13" strokeWidth="2.4" />
      <line x1="12" y1="5" x2="12" y2="13" strokeWidth="2.4" />
      <line x1="16" y1="5" x2="16" y2="13" strokeWidth="2.4" />
    </svg>
  )
}

export function FileNewIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M14.5 3H7a2.5 2.5 0 0 0-2.5 2.5v13A2.5 2.5 0 0 0 7 21h10a2.5 2.5 0 0 0 2.5-2.5V8.5L14.5 3Z" />
      <path d="M14 3v5.5h5.5" />
    </svg>
  )
}

export function ImportIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M4 17v1.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V17" />
    </svg>
  )
}

export function SaveIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
      <path d="M17 21v-7H7v7" />
      <path d="M7 3v5h8" />
    </svg>
  )
}

export function ExportIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 15V3" />
      <path d="m7 8 5-5 5 5" />
      <path d="M4 17v1.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V17" />
    </svg>
  )
}

export function AudioWaveIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" className={className} aria-hidden="true">
      <line x1="4" y1="10" x2="4" y2="14" />
      <line x1="8" y1="7" x2="8" y2="17" />
      <line x1="12" y1="4" x2="12" y2="20" />
      <line x1="16" y1="7" x2="16" y2="17" />
      <line x1="20" y1="10" x2="20" y2="14" />
    </svg>
  )
}

export function PrintIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 9V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v5" />
      <rect x="4" y="9" width="16" height="8" rx="2.5" />
      <path d="M7 14h10v6a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1v-6Z" />
    </svg>
  )
}

export function CheckCircleIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="m9 12.2 2 2 4.2-4.4" />
    </svg>
  )
}

export function AlertCircleIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="8" x2="12" y2="12.5" />
      <circle cx="12" cy="16" r="0.8" fill="currentColor" />
    </svg>
  )
}

export function ArrowRightIcon({ size = 16, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

export function HomeIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
      <path d="M9.5 21v-6.5h5V21" />
    </svg>
  )
}

export function ChatBubbleIcon({ size = 13, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
    </svg>
  )
}
