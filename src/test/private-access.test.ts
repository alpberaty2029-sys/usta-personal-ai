import { describe, expect, it } from "vitest";

import { isAuthorizedUstaAccount, isSameOrigin } from "@/lib/private-access";

const confirmedOwner = {
  id: "owner-id",
  email: "owner@example.com",
  email_confirmed_at: "2026-01-01T00:00:00Z",
};

describe("single-owner Usta access", () => {
  it("allows only the configured owner email, ignoring case and surrounding spaces", () => {
    expect(isAuthorizedUstaAccount(confirmedOwner, "  OWNER@example.com  ")).toBe(true);
  });

  it("denies a different confirmed account", () => {
    expect(
      isAuthorizedUstaAccount(
        { ...confirmedOwner, email: "other@example.com" },
        "owner@example.com",
      ),
    ).toBe(false);
  });

  it("fails closed when no owner email is configured", () => {
    expect(isAuthorizedUstaAccount(confirmedOwner, undefined)).toBe(false);
    expect(isAuthorizedUstaAccount(confirmedOwner, " ")).toBe(false);
  });

  it("denies an owner account until its email is confirmed", () => {
    expect(
      isAuthorizedUstaAccount({ ...confirmedOwner, email_confirmed_at: null }, "owner@example.com"),
    ).toBe(false);
  });

  it("rejects cross-origin and malformed request origins", () => {
    expect(isSameOrigin("https://usta.example", "https://usta.example/api/chat")).toBe(true);
    expect(isSameOrigin("https://attacker.example", "https://usta.example/api/chat")).toBe(false);
    expect(isSameOrigin("not a URL", "https://usta.example/api/chat")).toBe(false);
  });
});
