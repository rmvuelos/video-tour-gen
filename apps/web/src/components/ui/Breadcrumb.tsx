import type { ComponentProps } from 'react'

type Item = { label: string; href?: string }
type Props = Omit<ComponentProps<'nav'>, 'children'> & { items: Item[] }

export function Breadcrumb({ items, ...rest }: Props) {
  return (
    <nav aria-label="Breadcrumb" {...rest}>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label font-semibold text-fg-muted uppercase">
        {items.map(({ label, href }, i) => {
          const last = i === items.length - 1
          return (
            <li
              key={`${i}-${label}`}
              className={`flex items-center gap-2 ${last ? 'max-w-full min-w-0' : 'shrink-0'} ${!last && !href ? 'max-sm:hidden' : ''}`}
            >
              {href && !last ? (
                <a
                  href={href}
                  className="inline-flex min-h-6 items-center rounded-control hover:text-fg"
                >
                  {label}
                </a>
              ) : (
                <span
                  aria-current={last ? 'page' : undefined}
                  title={last ? label : undefined}
                  className="min-w-0 truncate"
                >
                  {label}
                </span>
              )}
              {!last && <span aria-hidden="true">/</span>}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
