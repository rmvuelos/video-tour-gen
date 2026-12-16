import type { ReactNode } from 'react'
import alert from '../../assets/icons/alert.svg'
import arrow from '../../assets/icons/arrow.svg'
import { Icon } from '../ui/Icon'

const ROW = 'flex items-center justify-between gap-4 border-b border-line py-4 text-body'

function Value({ children, warn }: { children: ReactNode; warn?: boolean | undefined }) {
  return (
    <span
      data-value=""
      className={`flex items-center gap-2 text-right font-semibold ${warn ? 'text-warning' : 'text-fg'}`}
    >
      {warn && <Icon src={alert} size="sm" />}
      {children}
    </span>
  )
}

/** Frame rows: the parameter in muted type on the left, its value on the right. */
export function Row({
  label,
  value,
  warn,
  note,
}: {
  label: string
  value: ReactNode
  warn?: boolean | undefined
  note?: string | undefined
}) {
  return (
    <div data-row="" className="border-b border-line">
      <div className="flex items-center justify-between gap-4 py-4 text-body">
        <span className="text-fg-muted">{label}</span>
        <Value warn={warn}>{value}</Value>
      </div>
      {note && <p className="-mt-2 pb-4 text-caption text-fg-muted">{note}</p>}
    </div>
  )
}

/** A row that unfolds into its list. Native details: keyboard and screen readers for free. */
export function ExpandableRow({
  label,
  value,
  children,
}: {
  label: string
  value: ReactNode
  children: ReactNode
}) {
  return (
    <details data-row="" className="group border-b border-line">
      <summary
        className={`${ROW} cursor-pointer list-none border-b-0 [&::-webkit-details-marker]:hidden`}
      >
        <span className="text-fg-muted">{label}</span>
        <span className="flex items-center gap-2">
          <Value>{value}</Value>
          <Icon src={arrow} size="sm" className="text-icon-muted group-open:rotate-90" />
        </span>
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  )
}
