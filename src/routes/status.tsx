import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useState } from "react";

import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { getAiStatus } from "@/lib/ai-status.functions";
import type { ProviderStatus } from "@/lib/llm";

export const Route = createFileRoute("/status")({
  head: () => ({
    meta: [{ title: "AI status · HKS Course Planner" }, { name: "robots", content: "noindex" }],
  }),
  component: StatusPage,
});

function StatusPage() {
  const check = useServerFn(getAiStatus);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ checkedAt: string; providers: ProviderStatus[] } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setResult(await check());
    } catch {
      setError("The status check itself failed. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="AI status"
        subtitle="Checks which AI services the app can reach. The app uses the first one that works and falls back to catalog search if none do."
      />
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-card sm:p-6">
        <Button onClick={() => void run()} disabled={busy} className="self-start">
          {busy ? <Loader2 className="animate-spin" /> : null} Run check
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {result && (
          <ul className="flex flex-col gap-2" aria-live="polite">
            {result.providers.map((p) => (
              <li key={p.name} className="flex items-start gap-2 text-sm">
                {p.ok ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-green-600" />
                ) : (
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                )}
                <span>
                  <span className="font-semibold">{p.name}:</span> {p.detail}
                </span>
              </li>
            ))}
            <li className="text-xs text-muted-foreground">Checked {result.checkedAt}</li>
          </ul>
        )}
      </div>
    </div>
  );
}
