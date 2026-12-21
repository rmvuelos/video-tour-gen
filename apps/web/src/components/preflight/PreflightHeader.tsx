import { Eyebrow } from '../ui/Eyebrow'
import { PageTitle } from '../PageTitle'
import { Stepper } from '../ui/Stepper'
import { STEPS } from '../UploadHeader'

const COPY = {
  check: {
    current: 1,
    phase: ['02', '2'],
    title: 'Check your floor plan.',
    lead: 'Trace walls, doors and rooms over your plan, set the scale and approve to build the 3D tour.',
  },
  tour: {
    current: 2,
    phase: ['03', '3'],
    title: 'Walk through your tour.',
    lead: 'Look around your approved plan in 3D, then download it as a GLB or a ZIP.',
  },
} as const

/**
 * Stepper and hero of step 02. The h1 is the title of the step (D-36: no "AI", the stepper keeps
 * its label); the project's name is in the breadcrumb and the document title.
 */
export function PreflightHeader({ phase = 'check' }: { phase?: keyof typeof COPY }) {
  const copy = COPY[phase]
  return (
    <header className="flex flex-col gap-hero">
      <Stepper steps={STEPS} current={copy.current} />
      <div className="flex flex-col gap-2">
        <Eyebrow tone="accent" aria-hidden="true">
          Phase {copy.phase[0]} / 03
        </Eyebrow>
        <span className="sr-only">Phase {copy.phase[1]} of 3</span>
        <PageTitle className="text-title-lg font-semibold sm:text-display-sm nav:text-display">
          {copy.title}
        </PageTitle>
        <p className="text-lead text-fg-muted">{copy.lead}</p>
      </div>
    </header>
  )
}
