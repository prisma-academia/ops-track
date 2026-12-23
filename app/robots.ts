import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { hostConfigFromEnv } from "@/lib/hosts";
import { robotsFor } from "@/lib/landing/seo";

/** PLAT-004: only the marketing site is indexable; every other host disallows all (see lib/landing/seo.ts). */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = (await headers()).get("host");
  return robotsFor(host, hostConfigFromEnv());
}
