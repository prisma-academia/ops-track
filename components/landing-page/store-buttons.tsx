import { STORE_ICONS, STORE_LINKS } from "@/lib/branding";
import { cn } from "@/lib/utils";

const BUTTON_CLASS = "inline-flex items-center gap-3 rounded-full bg-foreground text-background px-5 py-3";

function StoreButton({
  href,
  iconSrc,
  iconClassName,
  caption,
  title,
}: {
  href: string | null;
  iconSrc: string;
  iconClassName?: string;
  caption: string;
  title: string;
}) {
  const content = (
    <>
      <img src={iconSrc} alt="" className={cn("size-7 object-contain", iconClassName)} />
      <span className="flex flex-col items-start leading-tight">
        <span className="text-xs font-normal uppercase tracking-wide opacity-100">{href ? caption : "Coming soon on"}</span>
        <span className="text-base font-medium">{title}</span>
      </span>
    </>
  );
  // PLAT-004: no dead "#" links. Until the listing exists the badge is plain text.
  if (!href) {
    return (
      <span className={cn(BUTTON_CLASS, "opacity-70")} aria-label={`${title}: coming soon`}>
        {content}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn(BUTTON_CLASS, "transition-opacity hover:opacity-80")}>
      {content}
    </a>
  );
}

/** App Store and Google Play badges, linked from NEXT_PUBLIC_APP_STORE_URL / NEXT_PUBLIC_PLAY_STORE_URL. */
export function StoreButtons() {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <StoreButton href={STORE_LINKS.appStore} iconSrc={STORE_ICONS.appStore} iconClassName="invert dark:invert-0" caption="Download on the" title="App Store" />
      <StoreButton href={STORE_LINKS.playStore} iconSrc={STORE_ICONS.playStore} caption="Get it on" title="Google Play" />
    </div>
  );
}
