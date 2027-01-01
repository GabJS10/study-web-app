import { describe, expect, it } from "vitest";
import { localDay } from "./fechas";

describe("días locales", () => {
  it("localDay usa la fecha local, no la de UTC", () => {
    // 23:30 del 1 de diciembre en la zona del dispositivo, sea cual sea.
    expect(localDay(new Date(2026, 11, 1, 23, 30))).toBe("2026-12-01");
  });
});
