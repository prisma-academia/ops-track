/** CON-012 (`22` §2.4): customer contact details are masked in the console by default. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return email.length <= 2 ? "**" : `${email[0]}***`;
  const name = email.slice(0, at);
  return `${name[0]}${"*".repeat(Math.min(5, Math.max(2, name.length - 1)))}${email.slice(at)}`;
}
