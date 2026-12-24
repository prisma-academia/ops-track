/**
 * ARCH-003 (spec §3): a tenant record is read by id through its repository
 * (lib/db/repositories), not with `findUnique({ where: { id } })` scattered
 * over services and routes. A repository owns the lookup, its select and the
 * not-found error, so every caller gets the same tenant-safe answer.
 *
 * The rule flags `<x>.<tenantModel>.findUnique(OrThrow)({ where: { id } })`
 * where `where` holds nothing but `id`. Tenant models are read from
 * lib/db/scoped-models.ts (STRICT_SCOPED and NULLABLE_SCOPED), so a new
 * tenant model is covered as soon as it is classified.
 *
 * Files that predate the rule are frozen in eslint/legacy-find-by-id.mjs.
 * That list only shrinks.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Prisma delegate names (camelCase) of the tenant-scoped models. */
export function tenantDelegates(source = readFileSync(fileURLToPath(new URL("../lib/db/scoped-models.ts", import.meta.url)), "utf8")) {
  const names = new Set();
  for (const set of ["STRICT_SCOPED", "NULLABLE_SCOPED"]) {
    const start = source.indexOf(`export const ${set}`);
    if (start < 0) continue;
    const end = source.indexOf("]);", start);
    for (const m of source.slice(start, end).matchAll(/"([A-Z][A-Za-z0-9]*)"/g)) names.add(m[1][0].toLowerCase() + m[1].slice(1));
  }
  return names;
}

const FINDERS = new Set(["findUnique", "findUniqueOrThrow"]);
const keyName = (p) => (p.key.type === "Identifier" ? p.key.name : p.key.type === "Literal" ? String(p.key.value) : null);

const noFindUniqueById = {
  meta: {
    type: "suggestion",
    docs: { description: "Read tenant records by id through a repository (ARCH-003)." },
    schema: [],
    messages: { useRepository: "ARCH-003: read a {{model}} by id through its repository in lib/db/repositories (add a findById there), not findUnique({ where: { id } })." },
  },
  create(context) {
    const delegates = tenantDelegates();
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier" || !FINDERS.has(callee.property.name)) return;
        const target = callee.object;
        if (target.type !== "MemberExpression" || target.property.type !== "Identifier" || !delegates.has(target.property.name)) return;
        const arg = node.arguments[0];
        if (!arg || arg.type !== "ObjectExpression") return;
        const where = arg.properties.find((p) => p.type === "Property" && keyName(p) === "where");
        if (!where || where.value.type !== "ObjectExpression") return;
        const props = where.value.properties;
        if (props.length !== 1 || props[0].type !== "Property" || keyName(props[0]) !== "id") return;
        context.report({ node, messageId: "useRepository", data: { model: target.property.name } });
      },
    };
  },
};

export const repositoryPlugin = { meta: { name: "opstrack-repositories" }, rules: { "no-find-unique-by-id": noFindUniqueById } };
