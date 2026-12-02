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
    const { SECTIONS, resolveCourseKey } = await import("./courses");
    const { DEFAULT_FILTERS, aiShortlist } = await import("./matching");

    const profile = {
      term: "2026 Fall",
      goals: "Join a strategy consulting firm working on development and public sector clients.",
      skills: "",
      chips: ["Data analysis", "Negotiation"],
      areas: [],
      targetCredits: 16,
      unavailable: [],
    };
    const data = { ...profile, candidateKeys: aiShortlist(SECTIONS, profile, DEFAULT_FILTERS) };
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
