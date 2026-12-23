import { describe, expect, it } from "vitest";
import { limitPromptFor, limitState } from "@/lib/billing/limit-prompt";

describe("SS-005 plan limit prompt", () => {
  it("is quiet with room, warns near the limit and says so at it", () => {
    expect(limitState(0, null)).toBe("ok");
    expect(limitState(3, 10)).toBe("ok");
    expect(limitState(8, 10)).toBe("near");
    expect(limitState(1, 2)).toBe("near");
    expect(limitState(10, 10)).toBe("at");
    expect(limitState(12, 10)).toBe("at");
  });

  it("words the prompt", () => {
    expect(limitPromptFor("stations", 1, 10)).toBeNull();
    expect(limitPromptFor("trucks", 4, 5)).toMatchObject({ state: "near", title: "4 of 5 trucks used", body: "1 more truck can be added on your plan." });
    expect(limitPromptFor("stations", 1, 1)).toMatchObject({ state: "at", title: "You've used the 1 station on your plan" });
    expect(limitPromptFor("clients", 20, 20)).toMatchObject({ state: "at", title: "You've used all 20 active clients on your plan" });
    expect(limitPromptFor("users", 5, null)).toBeNull();
  });
});
