import { createServerFn } from "@tanstack/react-start";

import type { ProviderStatus } from "./llm";

/** Checks each AI provider once. Used by the /status page; reports status only, never keys. */
export const getAiStatus = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ checkedAt: string; providers: ProviderStatus[] }> => {
    const { checkProviders } = await import("./llm");
    return { checkedAt: new Date().toISOString(), providers: await checkProviders() };
  },
);
