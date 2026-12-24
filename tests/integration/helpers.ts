import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";

export const asPlatform = <T>(fn: () => Promise<T>): Promise<T> =>
  // Prisma queries are lazy thenables: await inside the scope.
  Promise.resolve(runWithContext({ mode: "platform", tenantId: null }, async () => await fn()));

let n = 0;
export function uniq(prefix: string) {
  n++;
  return `${prefix}${Date.now().toString(36)}${n}`;
}

export async function makeTenant(name = "Acme Fuels") {
  return asPlatform(() => prisma.tenant.create({ data: { name, slug: uniq("t") } }));
}

export { prisma };
