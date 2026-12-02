/**
 * Server-only helper for structured (JSON) AI replies.
 *
 * Provider order:
 *   1. Google Gemini, when the GEMINI_API_KEY secret is set (optional GEMINI_MODEL is tried first).
 *   2. Lovable's AI gateway (uses LOVABLE_API_KEY, managed by Lovable).
 * If every provider fails, it throws and the caller shows its non-AI fallback.
 *
 * Keys are read from the server environment only; nothing here runs in the browser.
 */

export type ChatMessage = { role: "user" | "assistant"; content: string };

export type JsonRequest = {
  instructions: string;
  messages: ChatMessage[];
  /** Name for the output format (used by the Lovable gateway). */
  schemaName: string;
  /** JSON Schema describing the reply object. */
  schema: Record<string, unknown>;
};

export const DEFAULT_GEMINI_MODELS = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];

/** Fastest model, tried first for big jobs like ranking the whole catalog. */
const FAST_GEMINI_MODEL = "gemini-3.5-flash-lite";

export type GenerateOptions = {
  /** Per-request timeout for each provider attempt. */
  timeoutMs?: number;
  /** Try the fastest Gemini model first (for large prompts). */
  preferFast?: boolean;
};

/** GEMINI_MODEL (if set) is tried first, then the defaults. */
function geminiModels(preferFast = false): string[] {
  const override = readEnv("GEMINI_MODEL");
  const ordered = [...(override ? [override] : []), ...DEFAULT_GEMINI_MODELS];
  return [...new Set(preferFast ? [FAST_GEMINI_MODEL, ...ordered] : ordered)];
}
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 20_000;

function readEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name]?.trim() || undefined;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
}

/** Pulls a JSON object out of model text, tolerating ```json fences or stray prose. */
export function extractJson(text: string): unknown {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error("Model reply was not JSON");
  }
}

/** Gemini's free tier sometimes answers 503/429 ("high demand"); retry once after a short pause. */
async function callGemini(
  apiKey: string,
  model: string,
  req: JsonRequest,
  timeoutMs = TIMEOUT_MS,
): Promise<string> {
  try {
    return await callGeminiOnce(apiKey, model, req, timeoutMs);
  } catch (e) {
    if (!/^HTTP (503|429)\b/.test(errorText(e))) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return callGeminiOnce(apiKey, model, req, timeoutMs);
  }
}

async function callGeminiOnce(
  apiKey: string,
  model: string,
  req: JsonRequest,
  timeoutMs: number,
): Promise<string> {
  const res = await fetch(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text: `${req.instructions}\n\nOUTPUT FORMAT\nReply with only one JSON object (no markdown) that matches this JSON Schema:\n${JSON.stringify(req.schema)}`,
          },
        ],
      },
      contents: req.messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: { responseMimeType: "application/json", temperature: 0.3 },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
  if (!text) throw new Error("Empty reply");
  return text;
}

async function callLovable(req: JsonRequest): Promise<string> {
  const { generateResponse } = await import("@lovable.dev/ai-gateway");
  const res = await generateResponse({
    model: "openai/gpt-6-astra",
    reasoning: { effort: "low" },
    instructions: req.instructions,
    input: req.messages.map((m) => ({ role: m.role, content: m.content })),
    text: {
      format: { type: "json_schema", name: req.schemaName, strict: true, schema: req.schema },
    },
  });
  let text = "";
  for (const item of res.output ?? []) {
    if (item.type !== "message") continue;
    for (const c of item.content) {
      if (c.type === "output_text") text += c.text;
    }
  }
  if (!text) throw new Error("Empty reply");
  return text;
}

/**
 * Asks the first working provider for a JSON reply and validates it with `parse`.
 * A provider whose reply fails validation counts as failed, so the next one is tried.
 */
export async function generateJson<T>(
  req: JsonRequest,
  parse: (value: unknown) => T,
  options: GenerateOptions = {},
): Promise<T> {
  const failures: string[] = [];

  const geminiKey = readEnv("GEMINI_API_KEY");
  if (geminiKey) {
    for (const model of geminiModels(options.preferFast)) {
      try {
        return parse(extractJson(await callGemini(geminiKey, model, req, options.timeoutMs)));
      } catch (e) {
        failures.push(`gemini/${model}: ${errorText(e)}`);
      }
    }
  }

  try {
    return parse(extractJson(await callLovable(req)));
  } catch (e) {
    failures.push(`lovable: ${errorText(e)}`);
  }

  console.error(`[ai] all providers failed — ${failures.join(" | ")}`);
  throw new Error("AI unavailable");
}

export type ProviderStatus = { name: string; ok: boolean; detail: string; ms?: number };

/**
 * Runs one request against every provider separately and reports what each returned.
 * `describe` turns a successful reply into a short summary. Never returns key values.
 */
export async function checkEachProvider(
  req: JsonRequest,
  describe: (value: unknown) => string,
  options: GenerateOptions = {},
): Promise<ProviderStatus[]> {
  const out: ProviderStatus[] = [];
  const timed = async (name: string, run: () => Promise<string>) => {
    const start = Date.now();
    try {
      const detail = describe(extractJson(await run()));
      out.push({ name, ok: true, detail, ms: Date.now() - start });
    } catch (e) {
      out.push({ name, ok: false, detail: errorText(e), ms: Date.now() - start });
    }
  };

  const geminiKey = readEnv("GEMINI_API_KEY");
  if (!geminiKey) {
    out.push({ name: "Gemini", ok: false, detail: "GEMINI_API_KEY secret is not set" });
  } else {
    for (const model of geminiModels(options.preferFast)) {
      await timed(`Gemini (${model})`, () => callGemini(geminiKey, model, req, options.timeoutMs));
    }
  }
  await timed("Lovable AI", () => callLovable(req));
  return out;
}

/** Sends one tiny request to each provider. */
export function checkProviders(): Promise<ProviderStatus[]> {
  return checkEachProvider(
    {
      instructions: 'Reply with {"ok": true}.',
      messages: [{ role: "user", content: "ping" }],
      schemaName: "ping",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["ok"],
        properties: { ok: { type: "boolean" } },
      },
    },
    () => "working",
  );
}
