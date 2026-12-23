import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: { id: "test-owner", email: "owner@example.test", email_confirmed_at: "2026-01-01" },
        },
        error: null,
      }),
    },
  }),
}));

import { Route } from "@/routes/api/chat";

const handlers = (
  Route as unknown as {
    server: { handlers: Record<"GET" | "POST", (args: { request: Request }) => Promise<Response>> };
  }
).server.handlers;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function configureTestEnvironment() {
  vi.stubEnv("OWNER_EMAIL", "owner@example.test");
  vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  vi.stubEnv("OPENAI_API_KEY", "unit-test-only-key");
  vi.stubEnv("Usta", "");
}

describe("chat API secret selection", () => {
  it("reports the existing OPENAI_API_KEY as configured without requiring Usta", async () => {
    configureTestEnvironment();
    const response = await handlers.GET({
      request: new Request("https://app.example.test/api/chat", {
        headers: { Authorization: "Bearer test.session.token" },
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ configured: true });
  });

  it("uses the server secret to send the message to OpenAI and stream its answer", async () => {
    configureTestEnvironment();
    const upstream = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'data: {"type":"response.output_text.delta","delta":"OK"}\n\n' +
            'data: {"type":"response.completed"}\n\n',
        ),
      );
    vi.stubGlobal("fetch", upstream);
    const response = await handlers.POST({
      request: new Request("https://app.example.test/api/chat", {
        method: "POST",
        headers: { Authorization: "Bearer test.session.token", "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello" }],
          model: "gpt-6.2-sol",
          instructions: "Be helpful",
          temperature: 0.7,
        }),
      }),
    });
    expect(upstream).toHaveBeenCalledWith(
      "https://api.openai.com/v1/responses",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer unit-test-only-key" }),
        body: expect.stringContaining('"content":"Hello"'),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"text":"OK"');
    const requestBody = JSON.parse(upstream.mock.calls[0]?.[1]?.body ?? "{}");
    expect(requestBody.model).toBe("gpt-6.2-sol");
    expect(requestBody.reasoning).toEqual({ effort: "medium" });
    expect(requestBody).not.toHaveProperty("temperature");
    expect(requestBody.store).toBe(false);
    expect(requestBody.stream).toBe(true);
  });

  it("sends the latest user image inline with low detail and no OpenAI storage", async () => {
    configureTestEnvironment();
    const upstream = vi
      .fn()
      .mockResolvedValue(
        new Response(
          'data: {"type":"response.output_text.delta","delta":"Red"}\n\n' +
            'data: {"type":"response.completed"}\n\n',
        ),
      );
    vi.stubGlobal("fetch", upstream);
    const dataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const response = await handlers.POST({
      request: new Request("https://app.example.test/api/chat", {
        method: "POST",
        headers: { Authorization: "Bearer test.session.token", "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "What color is this?", images: [{ dataUrl }] }],
          model: "gpt-6.2-sol",
          instructions: "Be helpful",
          temperature: 0.7,
        }),
      }),
    });

    expect(response.status).toBe(200);
    const requestBody = JSON.parse(upstream.mock.calls[0]?.[1]?.body ?? "{}");
    expect(requestBody.input[0].content).toEqual([
      { type: "input_text", text: "What color is this?" },
      { type: "input_image", image_url: dataUrl, detail: "low" },
    ]);
    expect(requestBody.store).toBe(false);
  });

  it("rejects remote image URLs before calling OpenAI", async () => {
    configureTestEnvironment();
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await handlers.POST({
      request: new Request("https://app.example.test/api/chat", {
        method: "POST",
        headers: { Authorization: "Bearer test.session.token", "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [
            {
              role: "user",
              content: "Describe this",
              images: [{ dataUrl: "https://example.test/private-image.png" }],
            },
          ],
          model: "gpt-6.2-sol",
          instructions: "Be helpful",
          temperature: 0.7,
        }),
      }),
    });

    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("returns a handled service error, not a gateway failure, when OpenAI rejects the secret", async () => {
    configureTestEnvironment();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 401 })));
    const response = await handlers.POST({
      request: new Request("https://app.example.test/api/chat", {
        method: "POST",
        headers: { Authorization: "Bearer test.session.token", "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Hello" }],
          model: "gpt-6.2-sol",
          instructions: "Be helpful",
          temperature: 0.7,
        }),
      }),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      error: "OpenAI rejected the API key. Check that it is active and has model access.",
    });
  });
});
