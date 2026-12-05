import { Eye, EyeOff } from 'lucide-react'
import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { cn } from '@/lib/format'
import { isAllowedChar, resolveKind, sanitize, type InputKind } from '@/lib/inputRules'

interface FieldWrapperProps {
  id: string
  label?: string
  error?: string
  hint?: string
  required?: boolean
  className?: string
  children: ReactNode
}

function FieldWrapper({ id, label, error, hint, required, className, children }: FieldWrapperProps) {
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="label">
          {label}
          {required && <span className="ml-0.5 text-wine-600">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">{hint}</p>
      ) : null}
    </div>
  )
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  error?: string
  hint?: string
  icon?: ReactNode
  trailing?: ReactNode
  wrapperClassName?: string
  /**
   * Typing rule. Inferred when omitted: type="number" → number, type="tel" or a phone label → phone,
   * "Full name"/"Contact person" labels → person (no digits). See lib/inputRules.ts.
   */
  kind?: InputKind
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, error, hint, icon, trailing, wrapperClassName, className, id, required, kind: kindProp, ...rawProps },
  ref,
) {
  const generated = useId()
  const inputId = id ?? generated
  const props = applyInputRules(resolveKind(kindProp, rawProps.type, label, rawProps.inputMode), rawProps)
  return (
    <FieldWrapper id={inputId} label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
      <div className="relative">
        {icon && (
          <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-zinc-400 [&_svg]:size-4">
            {icon}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          required={required}
          aria-invalid={!!error}
          aria-describedby={error ? `${inputId}-error` : undefined}
          className={cn('field', icon && 'pl-10', trailing && 'pr-11', error && 'field-error', className)}
          {...props}
        />
        {trailing && <span className="absolute inset-y-0 right-1.5 flex items-center">{trailing}</span>}
      </div>
    </FieldWrapper>
  )
})

const NUMBER_BLOCKED_KEYS = new Set(['e', 'E', '+'])

/** Adds the typing rules for a kind on top of the field's own handlers. */
function applyInputRules(kind: InputKind, props: InputHTMLAttributes<HTMLInputElement>): InputHTMLAttributes<HTMLInputElement> {
  if (kind === 'text') return props
  const allowNegative = !(props.min !== undefined && props.min !== '' && Number(props.min) >= 0)
  const isNativeNumber = props.type === 'number'

  return {
    inputMode: kind === 'phone' ? 'tel' : kind === 'person' ? undefined : 'decimal',
    autoComplete: kind === 'phone' ? 'tel' : kind === 'person' ? 'name' : props.autoComplete,
    ...props,
    onKeyDown: (event) => {
      if (isNativeNumber && (NUMBER_BLOCKED_KEYS.has(event.key) || (event.key === '-' && !allowNegative))) {
        event.preventDefault()
      }
      props.onKeyDown?.(event)
    },
    onBeforeInput: (event) => {
      const data = (event.nativeEvent as InputEvent).data
      if (!isNativeNumber && data && !Array.from(data).every((ch) => isAllowedChar(kind, ch, allowNegative))) {
        event.preventDefault()
      }
      props.onBeforeInput?.(event)
    },
    onChange: (event) => {
      // Fallback for paste, autofill and mobile keyboards that bypass the per-key checks.
      if (!isNativeNumber) {
        const clean = sanitize(kind, event.target.value, allowNegative)
        if (clean !== event.target.value) event.target.value = clean
      }
      props.onChange?.(event)
    },
    onPaste: (event) => {
      if (isNativeNumber) {
        const text = event.clipboardData.getData('text')
        if (text && !/^-?\d*\.?\d*$/.test(text.trim().replace(/,/g, ''))) event.preventDefault()
      }
      props.onPaste?.(event)
    },
    onWheel: (event) => {
      // Scrolling the page over a focused number field must not silently change its value.
      if (isNativeNumber && document.activeElement === event.currentTarget) event.currentTarget.blur()
      props.onWheel?.(event)
    },
    onFocus: (event) => {
      // Typing replaces the current value (e.g. a default 0) instead of appending to it.
      // Deferred: a mouse click that focused the field would otherwise clear the selection again.
      if (isNativeNumber) {
        const field = event.currentTarget
        requestAnimationFrame(() => field.select())
      }
      props.onFocus?.(event)
    },
  }
}

export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'trailing'>>(
  function PasswordInput(props, ref) {
    const [visible, setVisible] = useState(false)
    return (
      <Input
        ref={ref}
        type={visible ? 'text' : 'password'}
        trailing={
          <button
            type="button"
            onClick={() => setVisible((value) => !value)}
            className="rounded-lg p-2 text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-zinc-800"
            aria-label={visible ? 'Hide password' : 'Show password'}
            tabIndex={-1}
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        }
        {...props}
      />
    )
  },
)

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  error?: string
  hint?: string
  wrapperClassName?: string
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, wrapperClassName, className, id, required, children, ...props },
  ref,
) {
  const generated = useId()
  const selectId = id ?? generated
  return (
    <FieldWrapper id={selectId} label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
      <select
        ref={ref}
        id={selectId}
        required={required}
        aria-invalid={!!error}
        className={cn('field appearance-none bg-[length:16px] bg-[right_0.75rem_center] bg-no-repeat pr-9', error && 'field-error', className)}
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23a1a1aa' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
        }}
        {...props}
      >
        {children}
      </select>
    </FieldWrapper>
  )
})

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  error?: string
  hint?: string
  wrapperClassName?: string
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, wrapperClassName, className, id, required, ...props },
  ref,
) {
  const generated = useId()
  const textareaId = id ?? generated
  return (
    <FieldWrapper id={textareaId} label={label} error={error} hint={hint} required={required} className={wrapperClassName}>
      <textarea
        ref={ref}
        id={textareaId}
        required={required}
        aria-invalid={!!error}
        className={cn('field min-h-[88px] resize-y', error && 'field-error', className)}
        {...props}
      />
    </FieldWrapper>
  )
})

interface SwitchProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: string
  description?: string
  disabled?: boolean
}

export function Switch({ checked, onChange, label, description, disabled }: SwitchProps) {
  return (
    <label className={cn('flex items-start gap-3', disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:ring-4 focus-visible:ring-wine-500/20 focus-visible:outline-none',
          checked ? 'bg-wine-600' : 'bg-zinc-300 dark:bg-zinc-700',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform',
            checked && 'translate-x-4',
          )}
        />
      </button>
      {(label || description) && (
        <span>
          {label && <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-200">{label}</span>}
          {description && <span className="block text-xs text-zinc-500 dark:text-zinc-400">{description}</span>}
        </span>
      )}
    </label>
  )
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
  indeterminate,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label?: ReactNode
  disabled?: boolean
  indeterminate?: boolean
}) {
  return (
    <label className={cn('inline-flex items-center gap-2 text-sm', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        ref={(element) => {
          if (element) element.indeterminate = !!indeterminate && !checked
        }}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 rounded border-zinc-300 accent-wine-600 dark:border-zinc-600"
      />
      {label}
    </label>
  )
}
