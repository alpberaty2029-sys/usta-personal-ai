import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  error: null as { code?: string; message?: string } | null,
  inserted: [] as Record<string, unknown>[],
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
    from: () => {
      let insertRows: Record<string, unknown>[] | null = null;
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (rows: Record<string, unknown>[]) => {
          insertRows = rows;
          return builder;
        },
        then: (resolve: (value: unknown) => void) => {
          if (insertRows) {
            const saved = insertRows.map((row, index) => ({
              id: `m${index}`,
              created_at: "2026-12-16T00:00:00Z",
              updated_at: "2026-12-16T00:00:00Z",
              ...row,
            }));
            db.inserted.push(...insertRows);
            return resolve({ data: saved, error: null });
          }
          return resolve({ data: db.error ? null : db.rows, error: db.error });
        },
      };
      return builder;
    },
  }),
}));

import { Route as ChatRoute } from "@/routes/api/chat";
import { Route as MemoryRoute } from "@/routes/api/memory";
import { Route as SpeechRoute } from "@/routes/api/speech";

type Handler = (args: { request: Request }) => Promise<Response>;
const handlersOf = (route: unknown) =>
  (route as { server: { handlers: Record<"GET" | "POST", Handler> } }).server.handlers;

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(`https://app.example.test${path}`, {
    method: "POST",
    headers: {
      Authorization: "Bearer test.session.token",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function streamResponse(text: string) {
  return new Response(
    `data: ${JSON.stringify({ type: "response.output_text.delta", delta: text })}\n\n` +
      'data: {"type":"response.completed"}\n\n',
  );
}

const chatBody = (overrides: Record<string, unknown> = {}) => ({
  messages: [{ role: "user", content: "Hello" }],
  model: "gpt-6.2-sol",
  instructions: "",
  temperature: 0.7,
  ...overrides,
});

beforeEach(() => {
  vi.stubEnv("OWNER_EMAIL", "owner@example.test");
  vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  vi.stubEnv("OPENAI_API_KEY", "unit-test-only-key");
  db.rows = [];
  db.error = null;
  db.inserted = [];
  db.user = { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("chat with memory and personality", () => {
  it("adds relevant memories and the personality to the instructions, keeping Sol settings", async () => {
    db.rows = [
      { content: "Name is Usta", category: "profile", updated_at: "2026-12-01T00:00:00Z" },
      { content: "Learning Rust", category: "project", updated_at: "2026-11-01T00:00:00Z" },
    ];
    const upstream = vi.fn().mockResolvedValue(streamResponse("Hi Usta"));
    vi.stubGlobal("fetch", upstream);

    const response = await handlersOf(ChatRoute).POST({
      request: post("/api/chat", chatBody({ personality: "concise", instructions: "Use metric." })),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Usta-Memories")).toBe("2");
    const body = JSON.parse(upstream.mock.calls[0]?.[1]?.body);
    expect(body.instructions).toContain("- Name is Usta");
    expect(body.instructions).toContain("Use metric.");
    expect(body.instructions).toContain("Be concise.");
    expect(body.reasoning).toEqual({ effort: "medium" });
    expect(body).not.toHaveProperty("temperature");
    expect(body.store).toBe(false);
  });

  it("keeps chatting when the memory table does not exist yet", async () => {
    db.error = { code: "PGRST205", message: "Could not find the table" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamResponse("OK")));
    const response = await handlersOf(ChatRoute).POST({ request: post("/api/chat", chatBody()) });
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Usta-Memories")).toBe("0");
  });

  it("sends PDFs as files, text documents as text, and images at the chosen detail", async () => {
    const upstream = vi.fn().mockResolvedValue(streamResponse("Done"));
    vi.stubGlobal("fetch", upstream);
    const pdf = "data:application/pdf;base64,JVBERi0xLjQK";
    const image = "data:image/jpeg;base64,/9j/4AAQ";
    const response = await handlersOf(ChatRoute).POST({
      request: post(
        "/api/chat",
        chatBody({
          messages: [
            {
              role: "user",
              content: "Compare these",
              attachments: [
                { kind: "pdf", name: "report.pdf", dataUrl: pdf },
                { kind: "text", name: "notes.md", text: "# Notes" },
                { kind: "image", name: "chart.jpg", dataUrl: image, detail: "high" },
              ],
            },
          ],
        }),
      ),
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(upstream.mock.calls[0]?.[1]?.body);
    expect(body.input[0].content).toEqual([
      { type: "input_text", text: "Compare these" },
      { type: "input_file", filename: "report.pdf", file_data: pdf },
      { type: "input_text", text: 'Contents of the attached file "notes.md":\n\n# Notes' },
      { type: "input_image", image_url: image, detail: "high" },
    ]);
  });

  it("rejects attachments on earlier messages, too many files, and non-PDF documents", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const text = { kind: "text", name: "a.txt", text: "x" };
    const cases = [
      chatBody({
        messages: [
          { role: "user", content: "One", attachments: [text] },
          { role: "assistant", content: "Ok" },
          { role: "user", content: "Two" },
        ],
      }),
      chatBody({
        messages: [{ role: "user", content: "Many", attachments: [text, text, text, text, text] }],
      }),
      chatBody({
        messages: [
          {
            role: "user",
            content: "Doc",
            attachments: [
              { kind: "pdf", name: "x.pdf", dataUrl: "data:text/html;base64,PGh0bWw+" },
            ],
          },
        ],
      }),
    ];
    for (const body of cases) {
      const response = await handlersOf(ChatRoute).POST({ request: post("/api/chat", body) });
      expect(response.status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("asks for a spoken style in voice mode", async () => {
    const upstream = vi.fn().mockResolvedValue(streamResponse("Sure"));
    vi.stubGlobal("fetch", upstream);
    await handlersOf(ChatRoute).POST({ request: post("/api/chat", chatBody({ voice: true })) });
    expect(JSON.parse(upstream.mock.calls[0]?.[1]?.body).instructions).toContain("by voice");
  });

  it("refuses other signed-in accounts", async () => {
    db.user = { id: "x", email: "intruder@example.test", email_confirmed_at: "2026-01-01" };
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await handlersOf(ChatRoute).POST({ request: post("/api/chat", chatBody()) });
    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe("memory extraction endpoint", () => {
  const openAIAnswer = (memories: unknown[]) =>
    new Response(
      JSON.stringify({
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: JSON.stringify({ memories }) }],
          },
        ],
      }),
    );

  it("does not call OpenAI for messages without personal facts", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await handlersOf(MemoryRoute).POST({
      request: post("/api/memory", { userMessage: "What is 2 + 2?", assistantMessage: "4" }),
    });
    expect(await response.json()).toEqual({ available: true, saved: [] });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("reports when memory storage is not set up", async () => {
    db.error = { code: "PGRST205" };
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const response = await handlersOf(MemoryRoute).POST({
      request: post("/api/memory", { userMessage: "My name is Usta and I live in Izmir" }),
    });
    expect(await response.json()).toEqual({ available: false, saved: [] });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("saves new, safe facts with a small model and skips sensitive ones", async () => {
    db.rows = [{ content: "Lives in Izmir" }];
    const upstream = vi.fn().mockResolvedValue(
      openAIAnswer([
        { content: "Name is Usta", category: "profile" },
        { content: "Lives in Izmir", category: "profile" },
        { content: "Password is hunter2", category: "other" },
      ]),
    );
    vi.stubGlobal("fetch", upstream);
    const response = await handlersOf(MemoryRoute).POST({
      request: post("/api/memory", {
        userMessage: "My name is Usta, I live in Izmir and my password is hunter2",
        assistantMessage: "Nice to meet you!",
      }),
    });
    const result = (await response.json()) as { saved: { content: string }[] };
    expect(result.saved.map((memory) => memory.content)).toEqual(["Name is Usta"]);
    expect(db.inserted).toEqual([
      { content: "Name is Usta", category: "profile", user_id: "owner-id", source: "auto" },
    ]);
    const body = JSON.parse(upstream.mock.calls[0]?.[1]?.body);
    expect(body.model).toBe("gpt-4o-mini");
    expect(body.store).toBe(false);
    expect(body.input[0].content).toContain("- Lives in Izmir");
  });

  it("requires the owner's session", async () => {
    const response = await handlersOf(MemoryRoute).POST({
      request: new Request("https://app.example.test/api/memory", {
        method: "POST",
        body: JSON.stringify({ userMessage: "My name is Usta" }),
      }),
    });
    expect(response.status).toBe(401);
  });
});

describe("speech endpoint", () => {
  it("turns text into speech with the server key", async () => {
    const upstream = vi.fn().mockResolvedValue(new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal("fetch", upstream);
    const response = await handlersOf(SpeechRoute).POST({
      request: post("/api/speech", { text: "Merhaba", voice: "nova", language: "tr-TR" }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(upstream.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/audio/speech");
    const body = JSON.parse(upstream.mock.calls[0]?.[1]?.body);
    expect(body).toMatchObject({ model: "gpt-4o-mini-tts", voice: "nova", input: "Merhaba" });
    expect(upstream.mock.calls[0]?.[1]?.headers.Authorization).toBe("Bearer unit-test-only-key");
  });

  it("rejects cross-origin and oversized requests", async () => {
    const upstream = vi.fn();
    vi.stubGlobal("fetch", upstream);
    const crossOrigin = await handlersOf(SpeechRoute).POST({
      request: post(
        "/api/speech",
        { text: "Hi", voice: "nova", language: "en-US" },
        { Origin: "https://evil.example" },
      ),
    });
    expect(crossOrigin.status).toBe(403);
    const oversized = await handlersOf(SpeechRoute).POST({
      request: post("/api/speech", { text: "x".repeat(2000), voice: "nova", language: "en-US" }),
    });
    expect(oversized.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});
