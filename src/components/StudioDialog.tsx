import { useEffect, useRef, useState } from 'react'
import { AlertCircleIcon, CheckCircleIcon, CloseIcon } from './StudioIcons'

export interface PromptDialogRequest {
  title: string
  description: string
  placeholder: string
  initialValue?: string
  confirmLabel?: string
  allowEmpty?: boolean
  onConfirm: (value: string) => void
}

function StudioPromptModalContent({
  request,
  onClose,
}: {
  request: PromptDialogRequest
  onClose: () => void
}) {
  const [value, setValue] = useState(request.initialValue ?? '')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const canSubmit = request.allowEmpty || value.trim().length > 0

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    request.onConfirm(value)
    onClose()
  }

  return (
    <div
      className="studio-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <form
        className="studio-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-modal-title"
        onSubmit={handleSubmit}
      >
        <div className="studio-modal-header">
          <div>
            <h3 id="studio-modal-title" className="studio-modal-title">
              {request.title}
            </h3>
            <p className="studio-modal-desc">{request.description}</p>
          </div>
          <button
            type="button"
            className="studio-icon-btn"
            onClick={onClose}
            aria-label="Chiudi"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <input
          ref={inputRef}
          type="text"
          className="studio-modal-input"
          value={value}
          placeholder={request.placeholder}
          onChange={(e) => setValue(e.target.value)}
        />

        <div className="studio-modal-actions">
          <button type="button" className="studio-btn is-pill" onClick={onClose}>
            Annulla
          </button>
          <button
            type="submit"
            className="studio-btn is-pill is-primary"
            disabled={!canSubmit}
          >
            {request.confirmLabel ?? 'Applica'}
          </button>
        </div>
      </form>
    </div>
  )
}

export function StudioPromptModal({
  request,
  onClose,
}: {
  request: PromptDialogRequest | null
  onClose: () => void
}) {
  if (!request) return null
  return (
    <StudioPromptModalContent
      key={`${request.title}::${request.initialValue ?? ''}`}
      request={request}
      onClose={onClose}
    />
  )
}

export interface StudioToastItem {
  id: number
  kind: 'info' | 'success' | 'error'
  message: string
}

export function StudioToastStack({
  toasts,
  onDismiss,
}: {
  toasts: StudioToastItem[]
  onDismiss: (id: number) => void
}) {
  if (toasts.length === 0) return null

  return (
    <div className="studio-toast-stack" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`studio-toast is-${toast.kind}`}>
          <span className="studio-toast-icon" aria-hidden="true">
            {toast.kind === 'error' ? (
              <AlertCircleIcon size={16} />
            ) : (
              <CheckCircleIcon size={16} />
            )}
          </span>
          <span className="studio-toast-msg">{toast.message}</span>
          <button
            type="button"
            className="studio-toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Chiudi notifica"
          >
            <CloseIcon size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
