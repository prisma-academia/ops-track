import type { MetadataRoute } from "next";
import { headers } from "next/headers";
import { hostConfigFromEnv } from "@/lib/hosts";
import { sitemapFor } from "@/lib/landing/seo";

/** PLAT-004: the public marketing pages, on the marketing host only (empty elsewhere). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const host = (await headers()).get("host");
  return sitemapFor(host, hostConfigFromEnv());
}
