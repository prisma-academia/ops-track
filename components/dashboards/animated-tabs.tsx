"use client"

import * as React from "react"
import { motion, AnimatePresence, useReducedMotion } from "motion/react"
import { HugeiconsIcon } from "@hugeicons/react"

import { cn } from "@/lib/utils"
import { MOTION } from "@/components/motion/presets"

export type AnimatedTab = {
  value: string
  label: string
  icon?: React.ComponentProps<typeof HugeiconsIcon>["icon"]
  content: React.ReactNode
}

/**
 * Pill-style tabs: rounded, bold, with a sliding active indicator
 * (shared-layout animation) and a soft cross-fade between panels.
 * Only the active panel is mounted, so heavy tabs (maps) mount lazily.
 */
export function AnimatedTabs({
  tabs,
  defaultValue,
  className,
}: {
  tabs: AnimatedTab[]
  defaultValue?: string
  className?: string
}) {
  const [value, setValue] = React.useState(defaultValue ?? tabs[0]?.value)
  const reduce = useReducedMotion()
  const id = React.useId()
  const active = tabs.find((t) => t.value === value) ?? tabs[0]

  return (
    <div className={cn("space-y-6", className)}>
      <div
        role="tablist"
        className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/60 p-1.5 shadow-xs backdrop-blur"
      >
        {tabs.map((tab) => {
          const isActive = tab.value === active.value
          return (
            <button
              key={tab.value}
              role="tab"
              type="button"
              aria-selected={isActive}
              onClick={() => setValue(tab.value)}
              className={cn(
                "relative isolate inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-bold tracking-tight transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                isActive ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {isActive && (
                <motion.span
                  layoutId={`${id}-pill`}
                  className="absolute inset-0 -z-10 rounded-full bg-primary shadow-md"
                  transition={
                    reduce ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 34 }
                  }
                />
              )}
              {tab.icon && <HugeiconsIcon icon={tab.icon} size={17} strokeWidth={2} />}
              {tab.label}
            </button>
          )
        })}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={active.value}
          role="tabpanel"
          initial={reduce ? false : { opacity: 0, y: MOTION.rise }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: -4 }}
          transition={{ duration: MOTION.base, ease: MOTION.ease }}
        >
          {active.content}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
