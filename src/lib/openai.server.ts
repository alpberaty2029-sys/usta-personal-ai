import { jsonError } from "@/lib/owner-access.server";

/** Server-only access to the user's own OpenAI key. Never import this from browser code. */
export function getOpenAIKey(): string | null {
  return process.env["OPENAI_API_KEY"] || null;
}

export function openAIUnavailable(): Response {
  return jsonError("OpenAI connection is temporarily unavailable. Please try again shortly.", 503);
}

export function openAIUnreachable(): Response {
  return jsonError(
    "Usta Personal AI could not reach OpenAI. Check your connection and try again.",
    502,
  );
}

/** Map an unsuccessful OpenAI status to a safe, user-facing error. */
export function openAIErrorResponse(status: number): Response {
  if (status === 401) {
    return jsonError(
      "OpenAI rejected the API key. Check that it is active and has model access.",
      503,
    );
  }
  if (status === 429) {
    return jsonError(
      "OpenAI is rate-limiting requests or the account needs billing attention.",
      429,
    );
  }
  if (status === 400 || status === 413) {
    return jsonError(
      "OpenAI could not process this request. Try a smaller file or a shorter message.",
      400,
    );
  }
  return jsonError("OpenAI could not answer right now. Please try again shortly.", 502);
}

/**
 * Server-only Admin key for OpenAI's organization Costs and Usage APIs. Never send it to the
 * browser, never log it, and never put it in a response or error message.
 */
export function getOpenAIAdminKey(): string | null {
  const key = process.env["OPENAI_ADMIN_KEY"]?.trim();
  return key ? key : null;
}

/** The Usta app's OpenAI project. Billing requests are always filtered to this project. */
export function getOpenAIProjectId(): string | null {
  const id = process.env["OPENAI_PROJECT_ID"]?.trim();
  return id ? id : null;
}
