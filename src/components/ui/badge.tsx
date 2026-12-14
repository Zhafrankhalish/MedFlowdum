import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "inline-flex items-center rounded-[var(--radius-ctrl)] border px-2 py-0.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus)]",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-[var(--color-accent)] text-[var(--color-accent-ink)]",
        secondary:
          "border-[var(--color-rule)] bg-[var(--color-paper-2)] text-[var(--color-ink-2)]",
        destructive:
          "border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] text-[var(--color-bad-ink)]",
        outline:
          "border-[var(--color-rule-strong)] bg-transparent text-[var(--color-ink-2)]",
        success:
          "border-[var(--color-ok-border)] bg-[var(--color-ok-bg)] text-[var(--color-ok-ink)]",
        warning:
          "border-[var(--color-warn-border)] bg-[var(--color-warn-bg)] text-[var(--color-warn-ink)]",
        danger:
          "border-[var(--color-bad-border)] bg-[var(--color-bad-bg)] text-[var(--color-bad-ink)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  )
}

export { Badge, badgeVariants }
