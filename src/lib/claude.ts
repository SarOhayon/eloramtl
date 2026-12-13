import Anthropic from "@anthropic-ai/sdk";

// The Claude client for the whole site. A key tied to a person (sk-ant-usr…) works across
// workspaces, so each request must name one: ANTHROPIC_WORKSPACE_ID (wrkspc_…), set in Amplify.
export function claude() {
  const workspace = (process.env.ANTHROPIC_WORKSPACE_ID ?? "").trim();
  return new Anthropic({
    apiKey: (process.env.ANTHROPIC_API_KEY ?? "").trim().replace(/^["']|["']$/g, ""),
    ...(workspace ? { defaultHeaders: { "anthropic-workspace-id": workspace } } : {}),
  });
}

// Anthropic's own words for a failed request, to show after a plain-English reason.
export const detail = (err: unknown) => (err instanceof Error ? err.message.replace(/\s+/g, " ").slice(0, 300) : String(err).slice(0, 300));
