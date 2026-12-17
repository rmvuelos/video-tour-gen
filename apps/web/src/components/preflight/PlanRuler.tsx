const MIN_PX = 24
const MAX_PX = 240

/** A ruler of 1 m on the screen (a tenth or ten times that when 1 m would be too small or too big). */
export function PlanRuler({ metersPerPx, scale }: { metersPerPx: number; scale: number }) {
  const px = (m: number) => (m / metersPerPx) * scale
  let metres = 1
  while (px(metres) > MAX_PX && metres > 0.001) metres /= 10
  while (px(metres) < MIN_PX && metres < 1000) metres *= 10
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute bottom-24 left-6 flex flex-col items-start gap-1 rounded-control bg-surface px-2 py-1 text-caption font-medium text-fg shadow-card max-sm:bottom-3"
    >
      <span>{`${Number(metres.toPrecision(3))} m`}</span>
      <span
        data-ruler=""
        style={{ width: px(metres) }}
        className="block h-2 border-x-2 border-b-2 border-fg"
      />
    </div>
  )
}
