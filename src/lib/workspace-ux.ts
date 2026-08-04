export type TargetEmptyState = {
  kind: "true_zero" | "filtered_zero";
  title: string;
  detail: string;
};

export function getTargetEmptyState(input: {
  visibleTargets: number;
  companyCount: number;
  peopleCount: number;
  hasFilters: boolean;
}): TargetEmptyState | null {
  if (input.visibleTargets > 0) return null;

  if (input.companyCount + input.peopleCount === 0 || !input.hasFilters) {
    return {
      kind: "true_zero",
      title: "No targets discovered yet.",
      detail:
        "Start a sourced discovery run to materialize companies, decision-makers, and public contact channels.",
    };
  }

  return {
    kind: "filtered_zero",
    title: "No targets match these filters.",
    detail:
      "The workspace has targets, but this view excludes them. Clear the filters to restore the full queue.",
  };
}

export function getTargetPageRange(input: {
  page: number;
  pageSize: number;
  total: number;
}) {
  if (input.total <= 0) return { start: 0, end: 0 };
  const pageSize = Math.max(1, input.pageSize);
  const totalPages = Math.max(1, Math.ceil(input.total / pageSize));
  const page = Math.min(totalPages, Math.max(1, input.page));
  return {
    start: (page - 1) * pageSize + 1,
    end: Math.min(input.total, page * pageSize),
  };
}

export function getMarketSpecDetailCounts(input: {
  proofPlan: unknown[];
  sprint: unknown[];
  versions: unknown[];
}) {
  return {
    proof: input.proofPlan.length,
    sprint: input.sprint.length,
    versions: input.versions.length,
  };
}
