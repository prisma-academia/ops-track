import type { ReactNode } from "react"

const BUSINESS_TZ = "Africa/Lagos"

function greetingFor(date: Date) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: BUSINESS_TZ }).format(date),
  )
  if (hour < 12) return "Good morning"
  if (hour < 17) return "Good afternoon"
  return "Good evening"
}

/**
 * Page greeting: muted date line, large time-of-day greeting with the user's
 * first name, and a one-line subtitle. Actions (e.g. the date filter) sit on the right.
 */
export function DashboardGreeting({
  firstName,
  subtitle,
  actions,
}: {
  firstName: string
  subtitle: string
  actions?: ReactNode
}) {
  const now = new Date()
  const dateLine = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: BUSINESS_TZ,
  }).format(now)

  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p suppressHydrationWarning className="text-sm text-muted-foreground">
          {dateLine}
        </p>
        <h1 suppressHydrationWarning className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">
          {greetingFor(now)}, {firstName}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </header>
  )
}
