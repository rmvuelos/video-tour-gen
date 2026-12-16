import type { ComponentProps } from 'react'
import arrow from '../../assets/icons/arrow.svg'
import { Icon } from './Icon'

type Variant = 'primary' | 'secondary' | 'danger' | 'cta'

// aria-disabled dims the colors, not the element: opacity would dim the focus ring too (1.4.11).
// The transparent 2px border is invisible but forced-colors mode paints it, so the button keeps
// an outline there. It sits inside the Figma height, so paddings are 2px short of the Figma ones.
const VARIANTS: Record<Variant, string> = {
  primary:
    'min-h-btn-pill min-w-btn-pill-w rounded-pill bg-action px-6 text-label font-medium text-fg-on-action enabled:not-aria-disabled:hover:bg-action-hover aria-disabled:bg-action/(--opacity-disabled) aria-disabled:text-fg-on-action/(--opacity-disabled)',
  secondary:
    'min-h-btn-soft min-w-btn-soft-w rounded-pill bg-control px-6 text-label font-medium text-fg enabled:not-aria-disabled:hover:bg-control-hover aria-disabled:bg-control/(--opacity-disabled) aria-disabled:text-fg/(--opacity-disabled)',
  danger:
    'min-h-btn-soft min-w-btn-soft-w rounded-pill bg-control px-6 text-label font-medium text-danger enabled:not-aria-disabled:hover:bg-control-hover aria-disabled:bg-control/(--opacity-disabled) aria-disabled:text-danger/(--opacity-disabled)',
  cta: 'min-h-btn-cta gap-btn-cta-gap rounded-control bg-action pr-btn-cta-end pl-btn-cta-start text-body font-semibold text-fg-on-action enabled:not-aria-disabled:hover:bg-action-hover aria-disabled:bg-action/(--opacity-disabled) aria-disabled:text-fg-on-action/(--opacity-disabled)',
}

type Props = ComponentProps<'button'> & { variant?: Variant }

/** Below 640 px the label may wrap (text at 200% in 320 px); the height is a minimum for that. */
/** `className` is for layout (margins, width), not for overriding the tokens of a variant. */
export function Button({
  variant = 'primary',
  type = 'button',
  className = '',
  children,
  ...rest
}: Props) {
  return (
    <button
      type={type}
      className={`inline-flex cursor-pointer items-center justify-center border-2 border-transparent max-w-full text-center max-sm:whitespace-normal sm:whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-(--opacity-disabled) aria-disabled:cursor-not-allowed forced-colors:aria-disabled:border-[GrayText] forced-colors:aria-disabled:text-[GrayText] ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
      {variant === 'cta' && <Icon src={arrow} />}
    </button>
  )
}
