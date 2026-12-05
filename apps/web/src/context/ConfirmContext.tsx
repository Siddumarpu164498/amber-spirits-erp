import { AlertTriangle, HelpCircle, MessageSquareText } from 'lucide-react'
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Textarea } from '@/components/ui/Field'
import { Modal } from '@/components/ui/Modal'

interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>

interface AskOptions {
  title: string
  message?: ReactNode
  label: string
  placeholder?: string
  /** Minimum characters; 0 makes the reason optional. */
  minLength?: number
  confirmLabel?: string
  danger?: boolean
}

/** Resolves to the entered text, or null when cancelled. */
type AskFn = (options: AskOptions) => Promise<string | null>

const ConfirmContext = createContext<ConfirmFn | null>(null)
const AskContext = createContext<AskFn | null>(null)

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((value: boolean) => void) | null>(null)

  const confirm = useCallback<ConfirmFn>(
    (next) =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve
        setOptions(next)
      }),
    [],
  )

  const settle = (value: boolean) => {
    resolver.current?.(value)
    resolver.current = null
    setOptions(null)
  }

  // In-app replacement for window.prompt (styled, themed, works on phones).
  const [ask, setAsk] = useState<AskOptions | null>(null)
  const [answer, setAnswer] = useState('')
  const [askError, setAskError] = useState<string | null>(null)
  const askResolver = useRef<((value: string | null) => void) | null>(null)
  const askFn = useCallback<AskFn>(
    (next) =>
      new Promise<string | null>((resolve) => {
        askResolver.current = resolve
        setAnswer('')
        setAskError(null)
        setAsk(next)
      }),
    [],
  )
  const settleAsk = (submit: boolean) => {
    if (submit && ask) {
      const min = ask.minLength ?? 1
      if (answer.trim().length < min) {
        setAskError(min <= 1 ? `${ask.label} is required` : `Please enter at least ${min} characters`)
        return
      }
    }
    askResolver.current?.(submit ? answer.trim() : null)
    askResolver.current = null
    setAsk(null)
  }

  return (
    <ConfirmContext.Provider value={confirm}>
    <AskContext.Provider value={askFn}>
      {children}
      <Modal
        open={!!ask}
        onClose={() => settleAsk(false)}
        title={ask?.title ?? ''}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => settleAsk(false)}>
              Cancel
            </Button>
            <Button variant={ask?.danger ? 'danger' : 'primary'} onClick={() => settleAsk(true)}>
              {ask?.confirmLabel ?? 'Continue'}
            </Button>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault()
            settleAsk(true)
          }}
          className="flex gap-4"
        >
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-wine-50 text-wine-600 dark:bg-wine-500/10">
            <MessageSquareText className="size-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-3 pt-1">
            {ask?.message && <div className="text-sm text-zinc-600 dark:text-zinc-300">{ask.message}</div>}
            <Textarea
              label={ask?.label}
              placeholder={ask?.placeholder}
              value={answer}
              onChange={(event) => {
                setAnswer(event.target.value)
                setAskError(null)
              }}
              error={askError ?? undefined}
              rows={3}
              autoFocus
              required={(ask?.minLength ?? 1) > 0}
            />
          </div>
        </form>
      </Modal>
      <Modal
        open={!!options}
        onClose={() => settle(false)}
        title={options?.title ?? ''}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => settle(false)}>
              {options?.cancelLabel ?? 'Cancel'}
            </Button>
            <Button variant={options?.danger ? 'danger' : 'primary'} onClick={() => settle(true)} autoFocus>
              {options?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      >
        <div className="flex gap-4">
          <div
            className={
              options?.danger
                ? 'flex size-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-500/10'
                : 'flex size-10 shrink-0 items-center justify-center rounded-full bg-wine-50 text-wine-600 dark:bg-wine-500/10'
            }
          >
            {options?.danger ? <AlertTriangle className="size-5" /> : <HelpCircle className="size-5" />}
          </div>
          <div className="pt-2 text-sm text-zinc-600 dark:text-zinc-300">{options?.message}</div>
        </div>
      </Modal>
    </AskContext.Provider>
    </ConfirmContext.Provider>
  )
}

/** Styled replacement for window.prompt: `const reason = await ask({ title, label })` (null = cancelled). */
export function useAsk() {
  const context = useContext(AskContext)
  if (!context) throw new Error('useAsk must be used within ConfirmProvider')
  return context
}

export function useConfirm() {
  const context = useContext(ConfirmContext)
  if (!context) throw new Error('useConfirm must be used within ConfirmProvider')
  return context
}
