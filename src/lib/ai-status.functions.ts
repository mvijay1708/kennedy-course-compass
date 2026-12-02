import { createServerFn } from "@tanstack/react-start";

import type { ProviderStatus } from "./llm";

/** Checks each AI provider once. Used by the /status page; reports status only, never keys. */
export const getAiStatus = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ checkedAt: string; providers: ProviderStatus[] }> => {
    const { checkProviders } = await import("./llm");
    return { checkedAt: new Date().toISOString(), providers: await checkProviders() };
  },
);

/** Runs a real "My matches" ranking for a sample profile against each provider. */
export const getPicksStatus = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ checkedAt: string; providers: ProviderStatus[] }> => {
    const { checkEachProvider } = await import("./llm");
    const { PICKS_OPTIONS, PicksOutputSchema, buildPicksRequest, candidateGroups } =
      await import("./ai-picks");
    const { SECTIONS, groupSections, isNonDegree, resolveCourseKey } = await import("./courses");

    const term = "2026 Fall";
    const candidateKeys = groupSections(
      SECTIONS.filter((s) => s.term === term && !isNonDegree(s)),
    ).map((g) => g.key);
    const data = {
      term,
      goals: "Join a strategy consulting firm working on development and public sector clients.",
      skills: "",
      chips: ["Data analysis", "Negotiation"],
      areas: [],
      candidateKeys,
    };
    const groups = candidateGroups(SECTIONS, data);
    const validKeys = groups.map((g) => g.key);

    const providers = await checkEachProvider(
      buildPicksRequest(groups, data),
      (v) => {
        const picks = PicksOutputSchema.parse(v).picks;
        const valid = picks.filter((p) => resolveCourseKey(p.key, validKeys));
        return `${picks.length} picks, ${valid.length} matched real courses (e.g. ${picks
          .slice(0, 2)
          .map((p) => JSON.stringify(p.key))
          .join(", ")})`;
      },
      PICKS_OPTIONS,
    );
    return { checkedAt: new Date().toISOString(), providers };
  },
);
