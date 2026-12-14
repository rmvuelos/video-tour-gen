import { useId, type ReactNode } from 'react'
import editIcon from '../assets/icons/edit.svg'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { Icon } from './ui/Icon'

type Props = {
  open: boolean
  onToggle: () => void
  /** The fields. They stay mounted while collapsed, so what was typed is kept. */
  children: ReactNode
}

/** Collapsible card for the optional project details; the toggle is a disclosure button. */
export function DetailsCard({ open, onToggle, children }: Props) {
  const [hintId, panelId] = [useId(), useId()]
  return (
    <Card className="flex min-h-spec-card flex-1 flex-col justify-center gap-6 p-card">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
        <Icon src={editIcon} className="text-fg-accent" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="text-title-sm font-semibold [overflow-wrap:anywhere]">
            Add optional project details
          </h2>
          <p id={hintId} className="text-body text-fg-muted [overflow-wrap:anywhere]">
            Dimensions, descriptions, materials, lighting or renovation notes.
          </p>
        </div>
        {/* The label stays the same when open: the state is aria-expanded, not the text. */}
        <Button
          variant="secondary"
          aria-expanded={open}
          aria-controls={panelId}
          aria-describedby={hintId}
          onClick={onToggle}
        >
          Add description
        </Button>
      </div>
      <div id={panelId} hidden={!open} className="flex flex-col gap-6">
        {children}
      </div>
    </Card>
  )
}
