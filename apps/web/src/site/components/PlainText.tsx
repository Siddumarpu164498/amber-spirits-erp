import { paragraphs } from '../utils'

export function PlainText({
  text,
  className = 'space-y-4 text-base leading-relaxed text-zinc-700',
}: {
  text: string | null | undefined
  className?: string
}) {
  const blocks = paragraphs(text)
  if (!blocks.length) return null
  return (
    <div className={className}>
      {blocks.map((block, i) => (
        <p key={i} className="whitespace-pre-wrap">
          {block}
        </p>
      ))}
    </div>
  )
}
