import { describe, expect, it } from "vitest";
import {
  computeAllColumnAlignments,
  detectDateTimeFormatKey,
  isStrictNumericValue,
} from "./colAlignment";

describe("isStrictNumericValue", () => {
  it("accepts integers, decimals, signed numbers, and comma-formatted numbers", () => {
    expect(isStrictNumericValue("0")).toBe(true);
    expect(isStrictNumericValue("0.25")).toBe(true);
    expect(isStrictNumericValue("-0.5")).toBe(true);
    expect(isStrictNumericValue("11")).toBe(true);
    expect(isStrictNumericValue("1,234,567.89")).toBe(true);
    expect(isStrictNumericValue("+42")).toBe(true);
  });

  it("rejects leading-zero codes and non-numeric strings", () => {
    expect(isStrictNumericValue("0145")).toBe(false);
    expect(isStrictNumericValue("00123")).toBe(false);
    expect(isStrictNumericValue("0145-0001292049")).toBe(false);
    expect(isStrictNumericValue("abc")).toBe(false);
    expect(isStrictNumericValue("")).toBe(false);
  });
});

describe("detectDateTimeFormatKey", () => {
  it("detects standard fixed-format dates and times", () => {
    expect(detectDateTimeFormatKey("2026-12-29")).toBe("ymd-dash");
    expect(detectDateTimeFormatKey("2026/12/29")).toBe("ymd-slash");
    expect(detectDateTimeFormatKey("29/12/2026")).toBe("dmy-slash");
    expect(detectDateTimeFormatKey("2026-12-29 14:30:00")).toBe("ymd-dash-hms");
    expect(detectDateTimeFormatKey("09:05")).toBe("hm");
    expect(detectDateTimeFormatKey("2026-12-2")).toBeNull();
  });
});

describe("computeAllColumnAlignments", () => {
  it("right-aligns numeric columns, centers fixed-length codes and dates, and left-aligns variable text", () => {
    const rows = [
      ["Code", "Qty", "Price", "CreatedAt", "Note"],
      ["A001", "11", "1,250.50", "2026-12-01", "First item"],
      ["B002", "3", "90", "2026-12-02", "Second"],
      ["C003", "", "-15.25", "2026-12-03", "Third note here"],
    ];

    expect(computeAllColumnAlignments(rows, 5, true)).toEqual({
      0: "center",
      1: "right",
      2: "right",
      3: "center",
      4: "left",
    });
  });

  it("left-aligns variable-length codes under strict fixed-length mode", () => {
    const rows = [
      ["0145-0001292049", "11", "3"],
      ["1-0001B3288784", "12", "4"],
    ];

    expect(computeAllColumnAlignments(rows, 3, false)).toEqual({
      0: "left",
      1: "right",
      2: "right",
    });
  });

  it("centers leading-zero fixed-length numeric codes rather than right-aligning", () => {
    const rows = [
      ["0001", "100"],
      ["0002", "200"],
    ];

    expect(computeAllColumnAlignments(rows, 2, false)).toEqual({
      0: "center",
      1: "right",
    });
  });

  it("does not center a single non-empty non-date text sample", () => {
    const rows = [["Header"], ["Remark"], [""]];
    expect(computeAllColumnAlignments(rows, 1, true)).toEqual({ 0: "left" });
  });

  it("keeps date columns centered even with mixed sample count = 1", () => {
    const rows = [["Date"], ["2026-12-29"]];
    expect(computeAllColumnAlignments(rows, 1, true)).toEqual({ 0: "center" });
  });
});
