import { AdminLoginForm } from "./form";
import { ThemeToggle } from "./theme-toggle";
import { LoginOrbit } from "./login-orbit";
import { loadTenantPageContext } from "@/lib/db/page-context";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { UnauthorizedToast } from "@/components/unauthorized-toast";
import { COMPANY_LOGO, COMPANY_NAME } from "@/lib/branding";
import { env, isProd } from "@/lib/env";

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

function BrandMark({
  logoUrl,
  name,
  className,
}: {
  logoUrl: string | null;
  name: string;
  className?: string;
}) {
  return logoUrl ? (
    <img src={logoUrl} alt="" className={className ?? "size-full object-cover"} />
  ) : name === COMPANY_NAME ? (
    <img src={COMPANY_LOGO.icon} alt="" className="size-3/5 object-contain" />
  ) : (
    <span className="text-sm font-semibold text-foreground">{initials(name)}</span>
  );
}

export default async function AdminLoginPage() {
  const { tenant } = await loadTenantPageContext();
  const settings = tenant ? parseTenantSettings(tenant.settingsJson) : null;
  const logoUrl =
    settings?.logoKey?.startsWith("http")
      ? settings.logoKey
      : settings?.logoKey && s3Configured()
      ? publicUrlForKey(settings.logoKey)
      : null;
  const backgroundUrl =
    settings?.backgroundKey?.startsWith("http")
      ? settings.backgroundKey
      : settings?.backgroundKey && s3Configured()
      ? publicUrlForKey(settings.backgroundKey)
      : null;
  const displayName = tenant?.name || COMPANY_NAME;
  const email = tenant?.companyEmail ?? null;
  const landingHref = `${isProd ? "https" : "http"}://${env.APP_DOMAIN}/`;

  return (
    <div className="grid min-h-svh bg-background lg:grid-cols-2">
      <UnauthorizedToast />

      {/* Brand panel */}
      <div className="@container sticky top-0 hidden h-svh flex-col overflow-hidden border-r bg-muted lg:flex">
        {backgroundUrl ? (
          <>
            <img src={backgroundUrl} alt="" className="absolute inset-0 size-full object-cover" />
            <div aria-hidden className="absolute inset-0 bg-background/20 dark:bg-background/40" />
            <div
              aria-hidden
              className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-background via-background/80 to-transparent"
            />
            <div className="flex-1" />
          </>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center [container-type:size]">
            <LoginOrbit center={<BrandMark logoUrl={logoUrl} name={displayName} />} />
          </div>
        )}
        <figure className="relative flex flex-col items-center gap-6 px-8 pb-8 @2xl:px-12 @2xl:pb-12">
          <blockquote className="max-w-136 text-balance text-center text-xl font-medium tracking-tight @xl:text-2xl @2xl:text-3xl/9.5">
            “Every litre, every trip and every naira, tracked in one place.”
          </blockquote>
          <figcaption className="flex items-center gap-3 text-sm">
            <span className="flex size-10 items-center justify-center overflow-hidden rounded-full border-2 border-background bg-background ring-1 ring-foreground/14">
              <img src={COMPANY_LOGO.icon} alt="" className="size-6 object-contain" />
            </span>
            <div>
              <p className="text-muted-foreground">Powered by</p>
              <p className="font-medium">{COMPANY_NAME}</p>
            </div>
          </figcaption>
        </figure>
      </div>

      {/* Form column */}
      <div className="flex min-h-svh flex-col justify-between gap-8 px-6 py-8 sm:px-10">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
              <BrandMark logoUrl={logoUrl} name={displayName} />
            </span>
            <span className="truncate text-base font-medium tracking-tight">{displayName}</span>
          </div>
          <ThemeToggle />
        </div>

        <div className="mx-auto flex w-full max-w-88 flex-col gap-8">
          <div className="flex flex-col gap-2">
            <h1 className="font-medium text-2xl tracking-tight">Welcome back</h1>
            <p className="text-muted-foreground text-sm">
              Log in to pick up where you left off.
            </p>
          </div>
          <AdminLoginForm />
        </div>

        <a
          href={landingHref}
          className="text-balance text-center text-muted-foreground text-sm transition-colors hover:text-foreground"
        >
          Powered by <span className="font-semibold text-foreground">{COMPANY_NAME}</span>
        </a>
      </div>
    </div>
  );
}
