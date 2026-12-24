import { describe, expect, it } from "vitest";
import { findDuplicates, idKey, partyMatchKey, phoneKey, scorePair, type DedupeParty } from "@/lib/parties/dedupe";
import { draftFrom } from "@/lib/parties/backfill";
import { parseRoleTerms } from "@/lib/parties/terms";

const p = (id: string, legalName: string, extra: Partial<DedupeParty> = {}): DedupeParty => ({ id, legalName, matchKey: partyMatchKey(legalName), ...extra });

describe("DM-004 party keys", () => {
  it("drops company filler and punctuation", () => {
    expect(partyMatchKey("Acme Nig. Ltd")).toBe("acme");
    expect(partyMatchKey("ACME NIGERIA LIMITED")).toBe("acme");
    expect(partyMatchKey("Bello & Sons Enterprises")).toBe("bello sons");
  });
  it("keeps the words when everything is filler", () => {
    expect(partyMatchKey("The Company Ltd")).toBe("the company ltd");
  });
  it("matches local and international phone forms", () => {
    expect(phoneKey("0803 123 4567")).toBe(phoneKey("+234 803 123 4567"));
    expect(phoneKey("123")).toBeNull();
  });
  it("normalises TIN and RC numbers", () => {
    expect(idKey("RC 123456")).toBe("123456");
    expect(idKey("1234-5678-0001")).toBe("123456780001");
  });
});

describe("DM-004 duplicate scoring", () => {
  it("a shared TIN is a near-certain match", () => {
    expect(scorePair(p("a", "Acme Ltd", { tin: "1234-5678" }), p("b", "Kano Haulage", { tin: "12345678" })).score).toBe(100);
  });
  it("different TINs veto the pair whatever the name", () => {
    expect(scorePair(p("a", "Acme Ltd", { tin: "11111111" }), p("b", "Acme Limited", { tin: "22222222" })).score).toBe(0);
  });
  it("same name plus same phone scores above the name alone", () => {
    const nameOnly = scorePair(p("a", "Acme Ltd"), p("b", "ACME NIGERIA LIMITED"));
    const withPhone = scorePair(p("a", "Acme Ltd", { phoneKey: "8031234567" }), p("b", "ACME NIGERIA LIMITED", { phoneKey: "8031234567" }));
    expect(nameOnly.reasons).toEqual(["same_name"]);
    expect(withPhone.score).toBeGreaterThan(nameOnly.score);
  });
  it("suggests pairs, skips dismissed ones and unrelated parties", () => {
    const parties = [p("1", "Dangote Transport Ltd"), p("2", "Dangote Transport Limited"), p("3", "Zenith Haulage")];
    expect(findDuplicates(parties).map((s) => [s.aId, s.bId])).toEqual([["1", "2"]]);
    expect(findDuplicates(parties, [["2", "1"]])).toEqual([]);
  });
});

describe("DM-004 backfill mapping", () => {
  it("an external organization becomes a station owner and a customer", () => {
    const d = draftFrom.organization({ id: "o1", name: " Kano Fuels ", type: "EXTERNAL", companyPhone: "08031234567", isActive: true });
    expect(d.roles).toEqual(["EXTERNAL_STATION_OWNER", "CUSTOMER"]);
    expect(d.legalName).toBe("Kano Fuels");
    expect(d.phone).toBe("08031234567");
  });
  it("an internal organization becomes the tenant's own company", () => {
    expect(draftFrom.organization({ id: "o2", name: "Head Office", type: "INTERNAL", isActive: true }).roles).toEqual(["INTERNAL_COMPANY"]);
  });
  it("a client without a company name is a person", () => {
    const d = draftFrom.client({ id: "c1", email: "ada@example.com", firstName: "Ada", lastName: "Obi", status: "ACTIVE" });
    expect(d.kind).toBe("PERSON");
    expect(d.legalName).toBe("Ada Obi");
    expect(d.roles).toEqual(["CLIENT_ACCOUNT_HOLDER"]);
  });
  it("role terms are validated", () => {
    expect(parseRoleTerms("SUPPLIER", { paymentTermsDays: 30 })).toEqual({ paymentTermsDays: 30 });
    expect(() => parseRoleTerms("SUPPLIER", { creditLimit: 5 })).toThrow();
  });
});
