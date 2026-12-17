import { Eyebrow } from '../ui/Eyebrow'
import { PageTitle } from '../PageTitle'
import { Stepper } from '../ui/Stepper'
import { STEPS } from '../UploadHeader'

/**
 * Stepper and hero of step 02. The h1 is the title of the step (D-36: no "AI", the stepper keeps
 * its label); the project's name is in the breadcrumb and the document title.
 */
export function PreflightHeader() {
  return (
    <header className="flex flex-col gap-hero">
      <Stepper steps={STEPS} current={1} />
      <div className="flex flex-col gap-2">
        <Eyebrow tone="accent" aria-hidden="true">
          Phase 02 / 03
        </Eyebrow>
        <span className="sr-only">Phase 2 of 3</span>
        <PageTitle className="text-title-lg font-semibold sm:text-display-sm nav:text-display">
          Check your floor plan.
        </PageTitle>
        <p className="text-lead text-fg-muted">
          Trace walls, doors and rooms over your plan, set the scale and approve to build the 3D
          tour.
        </p>
      </div>
    </header>
  )
}
