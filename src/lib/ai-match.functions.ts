import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  PICKS_OPTIONS,
  PicksOutputSchema,
  buildPicksRequest,
  candidateGroups,
  type AiPick,
} from "./ai-picks";
import { SECTIONS, resolveCourseKey } from "./courses";

export type { AiPick };

const InputSchema = z.object({
  term: z.string().max(40),
  goals: z.string().max(2000),
  skills: z.string().max(1000),
  chips: z.array(z.string().max(60)).max(30),
  areas: z.array(z.string().max(100)).max(10),
  /** Course keys (number|term) the student is eligible for, already filtered by availability and filters. */
  candidateKeys: z.array(z.string().max(60)).max(250),
});

/** Uses AI to pick the 15 best-fitting courses from the candidates and explain each in one line. */
export const getAiMatches = createServerFn({ method: "POST" })
  .validator((input: unknown) => InputSchema.parse(input))
  .handler(async ({ data }): Promise<{ picks: AiPick[] }> => {
    const { generateJson } = await import("./llm");

    const groups = candidateGroups(SECTIONS, data);
    if (groups.length === 0) return { picks: [] };

    const parsed = await generateJson(
      buildPicksRequest(groups, data),
      (v) => PicksOutputSchema.parse(v),
      PICKS_OPTIONS,
    );

    const validKeys = groups.map((g) => g.key);
    const seen = new Set<string>();
    const picks: AiPick[] = [];
    for (const p of parsed.picks) {
      const key = resolveCourseKey(p.key, validKeys);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      picks.push({ key, reason: p.reason.trim() });
    }
    return { picks: picks.slice(0, 15) };
  });
