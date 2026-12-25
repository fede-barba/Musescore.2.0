import { useMemo, useState } from 'react'
import type { PlanQuestion, PlanQuestionBatch, ProposedPlan } from './aiTools'

interface PlanQuestionsCardProps {
  batch: PlanQuestionBatch & {
    answered?: boolean
    answers?: Record<string, string>
  }
  disabled?: boolean
  onSubmitAnswers: (answers: Record<string, string>, formattedText: string) => void
}

function getQuestionAnswerText(
  q: PlanQuestion,
  selected: string[],
  freeText: string,
  usingFreeText: boolean,
): string {
  const custom = freeText.trim()
  if (q.multiSelect) {
    const parts = [...selected]
    if (usingFreeText && custom) {
      parts.push(custom)
    }
    return parts.join(', ')
  }
  if (usingFreeText) {
    return custom
  }
  return selected[0] || ''
}

export function PlanQuestionsCard({
  batch,
  disabled,
  onSubmitAnswers,
}: PlanQuestionsCardProps) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [selections, setSelections] = useState<Record<string, string[]>>({})
  const [freeTexts, setFreeTexts] = useState<Record<string, string>>({})
  const [useFreeText, setUseFreeText] = useState<Record<string, boolean>>({})

  const questions = batch.questions
  const total = questions.length
  const safeIndex = Math.min(currentIndex, Math.max(0, total - 1))
  const activeQ = questions[safeIndex]

  const answersById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const q of questions) {
      map[q.id] = getQuestionAnswerText(
        q,
        selections[q.id] || [],
        freeTexts[q.id] || '',
        Boolean(useFreeText[q.id]),
      )
    }
    return map
  }, [questions, selections, freeTexts, useFreeText])

  const answeredCount = useMemo(
    () => questions.filter((q) => Boolean(answersById[q.id]?.trim())).length,
    [questions, answersById],
  )

  if (batch.answered && batch.answers) {
    return (
      <div className="ai-plan-card is-answered" aria-label="Risposte pianificazione inviate">
        <div className="ai-plan-card-head">
          <span className="ai-plan-badge is-done">Risposte inviate</span>
          <span className="ai-plan-step-meta">
            {total} {total === 1 ? 'domanda' : 'domande'}
          </span>
        </div>
        <div className="ai-plan-answered-list">
          {questions.map((q, idx) => (
            <div key={q.id} className="ai-plan-answered-row">
              <span className="ai-plan-answered-q">
                {idx + 1}. {q.question}
              </span>
              <span className="ai-plan-answered-a">
                {batch.answers?.[q.id] || 'Lascio decidere a te'}
              </span>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!activeQ) return null

  const activeSelected = selections[activeQ.id] || []
  const activeFreeText = freeTexts[activeQ.id] || ''
  const activeUsingFreeText = Boolean(useFreeText[activeQ.id])

  const handleOptionClick = (label: string) => {
    if (disabled) return
    if (activeQ.multiSelect) {
      setSelections((prev) => {
        const cur = prev[activeQ.id] || []
        const exists = cur.includes(label)
        return {
          ...prev,
          [activeQ.id]: exists ? cur.filter((x) => x !== label) : [...cur, label],
        }
      })
    } else {
      setSelections((prev) => ({ ...prev, [activeQ.id]: [label] }))
      setUseFreeText((prev) => ({ ...prev, [activeQ.id]: false }))
    }
  }

  const handleActivateFreeText = () => {
    if (disabled) return
    setUseFreeText((prev) => ({
      ...prev,
      [activeQ.id]: activeQ.multiSelect ? !prev[activeQ.id] : true,
    }))
    if (!activeQ.multiSelect) {
      setSelections((prev) => ({ ...prev, [activeQ.id]: [] }))
    }
  }

  const handleFreeTextChange = (value: string) => {
    setFreeTexts((prev) => ({ ...prev, [activeQ.id]: value }))
    setUseFreeText((prev) => ({ ...prev, [activeQ.id]: value.trim().length > 0 || !activeQ.multiSelect }))
    if (!activeQ.multiSelect && value.trim().length > 0) {
      setSelections((prev) => ({ ...prev, [activeQ.id]: [] }))
    }
  }

  const handleSubmit = () => {
    if (disabled || answeredCount === 0) return
    const finalAnswers: Record<string, string> = {}
    const lines: string[] = ['Ecco le mie risposte per il piano:']
    questions.forEach((q, idx) => {
      const ans = answersById[q.id]?.trim() || 'Lascio decidere a te'
      finalAnswers[q.id] = ans
      lines.push(`${idx + 1}. ${q.question} -> ${ans}`)
    })
    onSubmitAnswers(finalAnswers, lines.join('\n'))
  }

  const isLast = safeIndex === total - 1

  return (
    <div className="ai-plan-card" role="region" aria-label="Domande di pianificazione">
      <div className="ai-plan-card-head">
        <div className="ai-plan-head-left">
          <span className="ai-plan-badge">
            Domanda {safeIndex + 1} di {total}
          </span>
          <span className="ai-plan-mode-tag">
            {activeQ.multiSelect ? 'Scelta multipla' : 'Scelta singola'}
          </span>
        </div>

        {total > 1 && (
          <div className="ai-plan-stepper-dots" role="tablist" aria-label="Naviga domande">
            {questions.map((q, idx) => {
              const isCurrent = idx === safeIndex
              const isAnswered = Boolean(answersById[q.id]?.trim())
              return (
                <button
                  key={q.id}
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  className={`ai-plan-step-pill${isCurrent ? ' is-current' : ''}${isAnswered ? ' is-filled' : ''}`}
                  onClick={() => setCurrentIndex(idx)}
                  disabled={disabled}
                  title={`Domanda ${idx + 1}: ${q.question}`}
                >
                  {idx + 1}
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="ai-plan-question-text">{activeQ.question}</div>

      <div className="ai-plan-options">
        {activeQ.options.map((opt, idx) => {
          const isSelected = activeSelected.includes(opt.label)
          return (
            <button
              key={`${activeQ.id}-opt-${idx}`}
              type="button"
              className={`ai-plan-option${isSelected ? ' is-selected' : ''}`}
              onClick={() => handleOptionClick(opt.label)}
              disabled={disabled}
            >
              <span className="ai-plan-option-num">{idx + 1}</span>
              <span className="ai-plan-option-body">
                <span className="ai-plan-option-label">{opt.label}</span>
                {opt.description && (
                  <span className="ai-plan-option-desc">{opt.description}</span>
                )}
              </span>
              <span className="ai-plan-option-check" aria-hidden="true">
                {isSelected ? '✓' : ''}
              </span>
            </button>
          )
        })}

        <div
          className={`ai-plan-option ai-plan-option-free${activeUsingFreeText ? ' is-selected' : ''}`}
          onClick={() => {
            if (!activeUsingFreeText) handleActivateFreeText()
          }}
        >
          <span className="ai-plan-option-num">{activeQ.options.length + 1}</span>
          <div className="ai-plan-free-wrap">
            <span className="ai-plan-option-label">Altro (risposta libera)</span>
            <input
              type="text"
              className="ai-plan-free-input"
              value={activeFreeText}
              disabled={disabled}
              placeholder={
                activeQ.freeTextPlaceholder || 'Scrivi la tua preferenza personalizzata…'
              }
              onFocus={() => {
                if (!activeUsingFreeText) {
                  setUseFreeText((prev) => ({ ...prev, [activeQ.id]: true }))
                  if (!activeQ.multiSelect) {
                    setSelections((prev) => ({ ...prev, [activeQ.id]: [] }))
                  }
                }
              }}
              onChange={(e) => handleFreeTextChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (!isLast) {
                    setCurrentIndex((i) => Math.min(total - 1, i + 1))
                  } else if (answeredCount > 0) {
                    handleSubmit()
                  }
                }
              }}
            />
          </div>
        </div>
      </div>

      <div className="ai-plan-card-footer">
        <button
          type="button"
          className="ai-plan-nav-btn"
          onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          disabled={disabled || safeIndex === 0}
        >
          ← Indietro
        </button>

        <div className="ai-plan-footer-right">
          {!isLast ? (
            <button
              type="button"
              className="ai-plan-nav-btn is-next"
              onClick={() => setCurrentIndex((i) => Math.min(total - 1, i + 1))}
              disabled={disabled}
            >
              Avanti →
            </button>
          ) : (
            <button
              type="button"
              className="ai-plan-submit-btn"
              onClick={handleSubmit}
              disabled={disabled || answeredCount === 0}
            >
              {total > 1
                ? `Invia risposte (${answeredCount}/${total})`
                : 'Invia risposta'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

interface ProposedPlanCardProps {
  plan: ProposedPlan & { status: 'pending' | 'approved' }
  disabled?: boolean
  onApproveAndExecute: () => void
  onRequestChanges: () => void
}

export function ProposedPlanCard({
  plan,
  disabled,
  onApproveAndExecute,
  onRequestChanges,
}: ProposedPlanCardProps) {
  const isApproved = plan.status === 'approved'

  return (
    <div className={`ai-plan-card ai-plan-proposal${isApproved ? ' is-approved' : ''}`}>
      <div className="ai-plan-card-head">
        <span className={`ai-plan-badge${isApproved ? ' is-done' : ''}`}>
          {isApproved ? 'Piano approvato' : 'Piano pronto'}
        </span>
        <span className="ai-plan-step-meta">{plan.steps.length} passi</span>
      </div>

      <div className="ai-plan-proposal-title">{plan.title}</div>
      {plan.summary && <div className="ai-plan-proposal-summary">{plan.summary}</div>}

      {plan.steps.length > 0 && (
        <ol className="ai-plan-steps-list">
          {plan.steps.map((step, idx) => (
            <li key={idx}>{step}</li>
          ))}
        </ol>
      )}

      {!isApproved && (
        <div className="ai-plan-proposal-actions">
          <button
            type="button"
            className="ai-plan-submit-btn"
            onClick={onApproveAndExecute}
            disabled={disabled}
          >
            Approva ed Esegui
          </button>
          <button
            type="button"
            className="ai-plan-nav-btn"
            onClick={onRequestChanges}
            disabled={disabled}
          >
            Modifica
          </button>
        </div>
      )}
    </div>
  )
}
