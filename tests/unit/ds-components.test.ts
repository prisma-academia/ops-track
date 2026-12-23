import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmptyState, ErrorState, StatusBadge, groupDecimal, normaliseDecimal, statusLabel, toneFor } from "@/components/ds";

describe("UX-002 design system components", () => {
  it("status badges map statuses to tones, always with an icon and a text label", () => {
    expect([toneFor("APPROVED"), toneFor("pending_approval"), toneFor("REJECTED"), toneFor("whatever"), toneFor(null)]).toEqual(["success", "warning", "danger", "neutral", "neutral"]);
    expect(statusLabel("PENDING_APPROVAL")).toBe("Pending approval");
    const html = renderToStaticMarkup(createElement(StatusBadge, { status: "PART_PAID" }));
    expect(html).toContain("Part paid");
    expect(html).toContain("bg-warning-soft");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  it("empty and error states announce themselves", () => {
    expect(renderToStaticMarkup(createElement(EmptyState, { title: "No fills yet" }))).toMatch(/role="status".*No fills yet/);
    const err = renderToStaticMarkup(createElement(ErrorState, { description: "Try again.", reference: "req_123" }));
    expect(err).toMatch(/role="alert"/);
    expect(err).toContain("req_123");
  });

  it("money and litres stay decimal strings", () => {
    expect(normaliseDecimal("₦1,234.5", 2)).toBe("1234.50");
    expect(normaliseDecimal("0012", 2)).toBe("12.00");
    expect(normaliseDecimal("33,000.125 L", 3)).toBe("33000.125");
    expect(normaliseDecimal("1.234", 2)).toBeNull();
    expect(normaliseDecimal("-5", 2)).toBeNull();
    expect(normaliseDecimal("", 2)).toBe("");
    expect(groupDecimal("1234567.50")).toBe("1,234,567.50");
  });
});
