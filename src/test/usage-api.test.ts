import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  tables: {} as Record<
    string,
    { data: unknown; error: { code?: string; message?: string } | null }
  >,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  insertBehavior: "ok" as "ok" | "error" | "throw" | "hang",
  user: { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-01-01" } as {
    id: string;
    email: string;
    email_confirmed_at: string;
  } | null,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: db.user }, error: db.user ? null : { message: "no" } }),
    },
    from: (table: string) => {
      let inserting: Record<string, unknown> | Record<string, unknown>[] | null = null;
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "order", "limit", "gte", "in", "eq"]) {
        builder[method] = () => builder;
      }
      builder["insert"] = (rows: Record<string, unknown> | Record<string, unknown>[]) => {
        inserting = rows;
        if (db.insertBehavior === "throw" && table === "api_usage_events") {
          throw new Error("database down");
        }
        return builder;
      };
      builder["then"] = (resolve: (value: unknown) => void) => {
        if (inserting) {
          const rows = Array.isArray(inserting) ? inserting : [inserting];
          if (table === "api_usage_events") {
            if (db.insertBehavior === "hang") return; // never resolves
            for (const row of rows) db.inserts.push({ table, row });
            return resolve({
              data: null,
              error: db.insertBehavior === "error" ? { message: "insert failed" } : null,
            });
          }
          return resolve({ data: rows.map((row, i) => ({ id: `m${i}`, ...row })), error: null });
        }
        return resolve(db.tables[table] ?? { data: [], error: null });
      };
      return builder;
    },
  }),
}));

import { Route as ChatRoute } from "@/routes/api/chat";
import { Route as MemoryRoute } from "@/routes/api/memory";
import { Route as SpeechRoute } from "@/routes/api/speech";
import { Route as UsageRoute } from "@/routes/api/usage";

type Handler = (args: { request: Request }) => Promise<Response>;
const handlers = (route: unknown) =>
  (route as { server: { handlers: Record<"GET" | "POST", Handler> } }).server.handlers;

const CONVERSATION = "4f1c2b8e-5d3a-4c6b-9e2f-1a2b3c4d5e6f";
const USAGE = {
  input_tokens: 1200,
  input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
  output_tokens: 300,
  output_tokens_details: { reasoning_tokens: 120 },
  total_tokens: 1500,
};

function request(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  return new Request(`https://app.example.test${path}`, {
    ...init,
    headers: {
      Authorization: "Bearer test.session.token",
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
}

function chatRequest(extra: Record<string, unknown> = {}) {
  return request("/api/chat", {
    method: "POST",
    body: JSON.stringify({
      messages: [{ role: "user", content: "Hello" }],
      model: "gpt-6.2-sol",
      instructions: "",
      temperature: 0.7,
      conversationId: CONVERSATION,
      ...extra,
    }),
  });
}

function openAIStream(...events: unknown[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
}

const usageRow = (overrides: Record<string, unknown> = {}) => ({
  created_at: "2026-12-16T09:00:00+00:00",
  feature: "chat",
  model: "gpt-6.2-sol",
  status: "completed",
  conversation_id: CONVERSATION,
  input_tokens: 1200,
  cached_input_tokens: 200,
  cache_write_tokens: 0,
  output_tokens: 300,
  reasoning_tokens: 120,
  total_tokens: 1500,
  image_count: 0,
  image_high_detail_count: 0,
  pdf_count: 0,
  text_file_count: 0,
  speech_characters: 0,
  ...overrides,
});

beforeEach(() => {
  vi.stubEnv("OWNER_EMAIL", "owner@example.test");
  vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  vi.stubEnv("OPENAI_API_KEY", "unit-test-only-key");
  db.tables = {};
  db.inserts = [];
  db.insertBehavior = "ok";
  db.user = { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("usage endpoint", () => {
  it("returns the owner's tracked records and conversation titles", async () => {
    db.tables["api_usage_events"] = {
      data: [usageRow({ created_at: "2026-12-16T10:00:00+00:00" }), usageRow()],
      error: null,
    };
    db.tables["conversations"] = { data: [{ id: CONVERSATION, title: "Trip plan" }], error: null };
    const response = await handlers(UsageRoute).GET({ request: request("/api/usage") });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const report = await response.json();
    expect(report.available).toBe(true);
    expect(report.events).toHaveLength(2);
    // Oldest first after reversing the newest-first query.
    expect(report.events[0].createdAt).toBe("2026-12-16T09:00:00+00:00");
    expect(report.events[0]).toMatchObject({ totalTokens: 1500, cachedInputTokens: 200 });
    expect(report.conversations).toEqual([{ id: CONVERSATION, title: "Trip plan" }]);
    expect(report.billing).toEqual({ connected: false });
  });

  it("handles no usage yet", async () => {
    db.tables["api_usage_events"] = { data: [], error: null };
    const report = await (
      await handlers(UsageRoute).GET({ request: request("/api/usage") })
    ).json();
    expect(report).toMatchObject({ available: true, events: [], conversations: [] });
  });

  it("reports when the usage table is not set up", async () => {
    db.tables["api_usage_events"] = { data: null, error: { code: "PGRST205" } };
    const report = await (
      await handlers(UsageRoute).GET({ request: request("/api/usage") })
    ).json();
    expect(report.available).toBe(false);
  });

  it("returns a clear error when the database fails", async () => {
    db.tables["api_usage_events"] = { data: null, error: { code: "57014", message: "timeout" } };
    const response = await handlers(UsageRoute).GET({ request: request("/api/usage") });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "Usage data could not be loaded. Please try again.",
    });
  });

  it("is available only to the signed-in owner", async () => {
    const anonymous = await handlers(UsageRoute).GET({
      request: new Request("https://app.example.test/api/usage"),
    });
    expect(anonymous.status).toBe(401);

    db.user = { id: "x", email: "someone@example.test", email_confirmed_at: "2026-01-01" };
    const stranger = await handlers(UsageRoute).GET({ request: request("/api/usage") });
    expect(stranger.status).toBe(403);

    db.user = { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
    const crossOrigin = await handlers(UsageRoute).GET({
      request: request("/api/usage", { headers: { Origin: "https://evil.example" } }),
    });
    expect(crossOrigin.status).toBe(403);
  });
});

describe("chat usage recording", () => {
  it("records OpenAI's reported usage without changing the Sol request or the stream", async () => {
    const upstream = vi
      .fn()
      .mockResolvedValue(
        openAIStream(
          { type: "response.output_text.delta", delta: "Hi" },
          { type: "response.completed", response: { usage: USAGE } },
        ),
      );
    vi.stubGlobal("fetch", upstream);
    const response = await handlers(ChatRoute).POST({
      request: chatRequest({
        messages: [
          {
            role: "user",
            content: "Look",
            attachments: [
              {
                kind: "image",
                name: "a.jpg",
                dataUrl: "data:image/jpeg;base64,/9j/",
                detail: "high",
              },
              { kind: "pdf", name: "b.pdf", dataUrl: "data:application/pdf;base64,JVBER" },
            ],
          },
        ],
      }),
    });
    const text = await response.text();
    expect(text).toBe('data: {"type":"delta","text":"Hi"}\n\ndata: {"type":"done"}\n\n');

    const body = JSON.parse(upstream.mock.calls[0]?.[1]?.body);
    expect(body.model).toBe("gpt-6.2-sol");
    expect(body.reasoning).toEqual({ effort: "medium" });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("conversationId");

    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]?.row).toMatchObject({
      user_id: "owner-id",
      conversation_id: CONVERSATION,
      feature: "chat",
      model: "gpt-6.2-sol",
      status: "completed",
      input_tokens: 1200,
      cached_input_tokens: 200,
      cache_write_tokens: 0,
      output_tokens: 300,
      reasoning_tokens: 120,
      total_tokens: 1500,
      image_count: 1,
      image_high_detail_count: 1,
      pdf_count: 1,
      text_file_count: 0,
    });
  });

  it("marks responses without reported usage, and incomplete responses, honestly", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(openAIStream({ type: "response.output_text.delta", delta: "Hi" })),
    );
    await (await handlers(ChatRoute).POST({ request: chatRequest() })).text();
    expect(db.inserts[0]?.row).toMatchObject({ status: "unreported", total_tokens: null });

    db.inserts = [];
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          openAIStream(
            { type: "response.output_text.delta", delta: "Partial" },
            { type: "response.incomplete", response: { usage: USAGE } },
          ),
        ),
    );
    await (await handlers(ChatRoute).POST({ request: chatRequest() })).text();
    expect(db.inserts[0]?.row).toMatchObject({ status: "incomplete", total_tokens: 1500 });
  });

  it("records a stopped reply as cancelled, without tokens", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"type":"response.output_text.delta","delta":"Hel"}\n\n',
                ),
              );
              // OpenAI is still generating when the user presses stop.
            },
          }),
        ),
      ),
    );
    const response = await handlers(ChatRoute).POST({ request: chatRequest() });
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(db.inserts).toHaveLength(1));
    expect(db.inserts[0]?.row).toMatchObject({ status: "cancelled", total_tokens: null });
  });

  it.each(["error", "throw"] as const)(
    "still delivers the full reply when recording fails (%s)",
    async (behavior) => {
      db.insertBehavior = behavior;
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            openAIStream(
              { type: "response.output_text.delta", delta: "Still here" },
              { type: "response.completed", response: { usage: USAGE } },
            ),
          ),
      );
      const response = await handlers(ChatRoute).POST({ request: chatRequest() });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('"text":"Still here"');
    },
  );

  it("does not let a slow database hold the reply for long", async () => {
    db.insertBehavior = "hang";
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          openAIStream(
            { type: "response.output_text.delta", delta: "Quick" },
            { type: "response.completed", response: { usage: USAGE } },
          ),
        ),
    );
    const started = Date.now();
    const response = await handlers(ChatRoute).POST({ request: chatRequest() });
    expect(await response.text()).toContain('"type":"done"');
    expect(Date.now() - started).toBeLessThan(4_500);
  }, 10_000);

  it("works for older clients that send no conversation id", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          openAIStream({ type: "response.completed", response: { usage: USAGE } }),
        ),
    );
    const response = await handlers(ChatRoute).POST({
      request: chatRequest({ conversationId: undefined }),
    });
    expect(response.status).toBe(200);
    await response.text();
    expect(db.inserts[0]?.row["conversation_id"]).toBeNull();
  });

  it("rejects a malformed conversation id before calling OpenAI", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await handlers(ChatRoute).POST({
      request: chatRequest({ conversationId: "not-a-uuid" }),
    });
    expect(response.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("memory and speech usage recording", () => {
  it("records the memory model's reported usage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            output: [
              {
                content: [{ type: "output_text", text: JSON.stringify({ memories: [] }) }],
              },
            ],
            usage: { ...USAGE, total_tokens: 90, input_tokens: 80, output_tokens: 10 },
          }),
        ),
      ),
    );
    const response = await handlers(MemoryRoute).POST({
      request: request("/api/memory", {
        method: "POST",
        body: JSON.stringify({ userMessage: "My name is Usta", conversationId: CONVERSATION }),
      }),
    });
    expect(response.status).toBe(200);
    expect(db.inserts[0]?.row).toMatchObject({
      feature: "memory",
      model: "gpt-4o-mini",
      status: "completed",
      total_tokens: 90,
      conversation_id: CONVERSATION,
    });
  });

  it("records speech as characters and still returns audio if recording fails", async () => {
    db.insertBehavior = "error";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2]))));
    const response = await handlers(SpeechRoute).POST({
      request: request("/api/speech", {
        method: "POST",
        body: JSON.stringify({ text: "Merhaba dünya", voice: "nova", language: "tr-TR" }),
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(db.inserts[0]?.row).toMatchObject({
      feature: "speech",
      model: "gpt-4o-mini-tts",
      speech_characters: 13,
      total_tokens: null,
    });
  });
});
