import { describe, expect, it } from "vitest";
import {
  getMarketSpecDetailCounts,
  getTargetEmptyState,
  getTargetPageRange,
} from "./workspace-ux";

describe("target workspace states", () => {
  it("distinguishes an undiscovered workspace from a filtered empty view", () => {
    expect(
      getTargetEmptyState({
        visibleTargets: 0,
        companyCount: 0,
        peopleCount: 0,
        hasFilters: false,
      })?.kind,
    ).toBe("true_zero");
    expect(
      getTargetEmptyState({
        visibleTargets: 0,
        companyCount: 8,
        peopleCount: 12,
        hasFilters: true,
      })?.kind,
    ).toBe("filtered_zero");
    expect(
      getTargetEmptyState({
        visibleTargets: 1,
        companyCount: 8,
        peopleCount: 12,
        hasFilters: true,
      }),
    ).toBeNull();
    expect(
      getTargetEmptyState({
        visibleTargets: 0,
        companyCount: 8,
        peopleCount: 12,
        hasFilters: false,
      })?.kind,
    ).toBe("true_zero");
  });

  it("calculates a bounded visible pagination range", () => {
    expect(getTargetPageRange({ page: 2, pageSize: 25, total: 63 })).toEqual({
      start: 26,
      end: 50,
    });
    expect(getTargetPageRange({ page: 9, pageSize: 25, total: 63 })).toEqual({
      start: 51,
      end: 63,
    });
    expect(getTargetPageRange({ page: 1, pageSize: 25, total: 0 })).toEqual({
      start: 0,
      end: 0,
    });
  });
});

describe("proof workspace details", () => {
  it("reports the drill-in counts shown on the Market Spec", () => {
    expect(
      getMarketSpecDetailCounts({
        proofPlan: [{}, {}, {}],
        sprint: [{}, {}],
        versions: [{}],
      }),
    ).toEqual({ proof: 3, sprint: 2, versions: 1 });
  });
});
