export function HealthWarning({ text, className = '' }: { text?: string | null; className?: string }) {
  if (!text) return null
  return (
    <p
      className={`text-xs leading-relaxed text-zinc-500 ${className}`}
      role="note"
    >
      {text}
    </p>
  )
}
