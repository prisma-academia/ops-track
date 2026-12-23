import { describe, expect, it } from "vitest";
import { hasErrors, lintTemplate, previewTemplate, renderTemplate, TemplateRenderError, type TemplateVariable } from "@/lib/shared/message-template";
import { SYSTEM_TEMPLATES } from "@/lib/comms/catalogue";

const vars: TemplateVariable[] = [
  { name: "tenantName", required: false, sample: "Kano Fuels Ltd" },
  { name: "link", required: true, sample: "https://kano.opstrack.test/pay" },
  { name: "invoiceNumber", required: false, sample: "" },
];
const codes = (issues: { code: string }[]) => issues.map((i) => i.code).sort();

describe("CON-007 template lint", () => {
  it("accepts a clean template", () => {
    const issues = lintTemplate("EMAIL", vars, { subject: "Hello {{ tenantName }}", title: "Pay now", body: "Pay here: {{link}}" });
    expect(issues).toEqual([]);
  });

  it("flags unknown variables, unused required ones, bad names and broken braces", () => {
    const issues = lintTemplate("EMAIL", vars, { subject: "Hi {{tenant}}", title: "{{1bad}}", body: "Amount {{amount}} and {{ tenantName }" });
    expect(codes(issues)).toEqual(["bad_placeholder", "missing_variable", "unbalanced_braces", "unknown_variable", "unknown_variable"]);
    expect(hasErrors(issues)).toBe(true);
  });

  it("needs the fields the channel sends and ignores the rest", () => {
    expect(codes(lintTemplate("EMAIL", vars, { body: "{{link}}" }))).toEqual(["field_required", "field_required"]);
    const sms = lintTemplate("SMS", vars, { subject: "Not sent", body: "Pay: {{link}}" });
    expect(sms).toEqual([expect.objectContaining({ level: "warning", code: "field_ignored", field: "subject" })]);
    expect(hasErrors(sms)).toBe(false);
  });

  it("measures length with the sample values filled in", () => {
    const long = lintTemplate("SMS", vars, { body: `${"x".repeat(150)} {{link}}` });
    expect(long).toEqual([expect.objectContaining({ level: "warning", code: "sms_parts" })]);
    expect(codes(lintTemplate("IN_APP", vars, { title: "t".repeat(121), body: "{{link}}" }))).toEqual(["too_long"]);
    expect(codes(lintTemplate("EMAIL", vars, { subject: "a\nb", title: "t", body: "{{link}}" }))).toEqual(["subject_newline"]);
  });

  it("rejects duplicate declarations", () => {
    expect(codes(lintTemplate("IN_APP", [...vars, vars[0]], { title: "t", body: "{{link}}" }))).toEqual(["duplicate_variable"]);
  });

  it("every built-in template starts clean", () => {
    for (const t of SYSTEM_TEMPLATES) expect(lintTemplate(t.channel, t.variables, t.starter), `${t.key} ${t.channel}`).toEqual([]);
  });
});

describe("CON-007 render", () => {
  it("fills values as plain text and leaves absent optional ones empty", () => {
    const r = renderTemplate("EMAIL", vars, { subject: "Invoice {{invoiceNumber}} for {{tenantName}}", title: "Pay", body: "<b>{{tenantName}}</b>: {{link}}" }, { tenantName: "A & B", link: "https://x.opstrack.test" });
    expect(r).toEqual({ subject: "Invoice  for A & B", title: "Pay", body: "<b>A & B</b>: https://x.opstrack.test" });
  });

  it("throws on a missing required value or an undeclared placeholder", () => {
    expect(() => renderTemplate("SMS", vars, { body: "{{link}}" }, {})).toThrow(TemplateRenderError);
    expect(() => renderTemplate("SMS", vars, { body: "{{nope}} {{link}}" }, { link: "l" })).toThrow(/unknown_variable/);
  });

  it("keeps the subject on one line and drops fields the channel does not send", () => {
    expect(renderTemplate("EMAIL", vars, { subject: "a {{tenantName}}", title: "t", body: "{{link}}" }, { tenantName: "x\r\nBcc: y", link: "l" }).subject).toBe("a x Bcc: y");
    expect(renderTemplate("SMS", vars, { subject: "s", title: "t", body: "{{link}}" }, { link: "l" })).toEqual({ subject: null, title: null, body: "l" });
  });

  it("previews with samples and shows unknown placeholders instead of failing", () => {
    const p = previewTemplate("IN_APP", vars, { title: "Hi {{tenantName}}", body: "{{link}} {{mystery}}" });
    expect(p.rendered).toEqual({ subject: null, title: "Hi Kano Fuels Ltd", body: "https://kano.opstrack.test/pay {{mystery}}" });
    expect(codes(p.issues)).toEqual(["unknown_variable"]);
  });
});
