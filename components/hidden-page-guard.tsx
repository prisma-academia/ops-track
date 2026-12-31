"use client";

import { useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isHiddenPath } from "@/lib/navigation/page-visibility";

/** Sends visitors of a switched-off page back to the module's overview. */
export function HiddenPageGuard({
  hidden,
  home,
  children,
}: {
  hidden: string[];
  home: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const blocked = isHiddenPath(pathname, hidden);

  useEffect(() => {
    if (blocked) router.replace(home);
  }, [blocked, home, router]);

  return blocked ? null : <>{children}</>;
}
