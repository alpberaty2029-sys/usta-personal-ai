import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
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
      getUser: async () => ({
        data: { user: auth.user },
        error: auth.user ? null : { message: "no" },
      }),
    },
  }),
}));

import { Route } from "@/routes/api/billing";
import { clearBillingCache } from "@/lib/openai-billing.server";

const ADMIN_KEY = "sk-admin-UNIT-TEST-ONLY-abcdefghijklmnop";
const CHAT_KEY = "sk-proj-UNIT-TEST-chat-key";
const PROJECT = "proj_AlpUnitTest01";

const GET = (
  Route as unknown as {
    server: { handlers: { GET: (a: { request: Request }) => Promise<Response> } };
  }
).server.handlers.GET;

function ownerRequest(headers: Record<string, string> = {}) {
  return new Request("https://app.example.test/api/billing", {
    headers: { Authorization: "Bearer test.session.token", ...headers },
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const today = Math.floor(Date.UTC(2026, 11, 16) / 1000);
const page = (results: unknown[], extra: Record<string, unknown> = {}) => ({
  object: "page",
  data: [{ object: "bucket", start_time: today, end_time: today + 86_400, results }],
  has_more: false,
  next_page: null,
  ...extra,
});
const PROJECT_OK = {
  object: "organization.project",
  id: PROJECT,
  name: "Usta AI",
  status: "active",
};
const COSTS_OK = page([
  {
    object: "organization.costs.result",
    amount: { value: 1.42, currency: "usd" },
    line_item: "gpt-6.2-sol, input",
    project_id: PROJECT,
  },
]);
const USAGE_OK = page([
  {
    object: "organization.usage.completions.result",
    project_id: PROJECT,
    model: "gpt-6.2-sol",
    input_tokens: 5000,
    input_cached_tokens: 1000,
    output_tokens: 800,
    num_model_requests: 7,
  },
]);

/** Route OpenAI admin calls to canned responses and record every request. */
function openai(
  routes: Partial<Record<"project" | "costs" | "usage", () => Response | Promise<Response>>>,
) {
  const calls: { url: URL; authorization: string | null }[] = [];
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    calls.push({ url, authorization: new Headers(init?.headers).get("Authorization") });
    if (url.pathname.startsWith("/v1/organization/projects/"))
      return (routes.project ?? (() => json(PROJECT_OK)))();
    if (url.pathname === "/v1/organization/costs")
      return (routes.costs ?? (() => json(COSTS_OK)))();
    if (url.pathname === "/v1/organization/usage/completions")
      return (routes.usage ?? (() => json(USAGE_OK)))();
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

async function billing(request = ownerRequest()) {
  const response = await GET({ request });
  const text = await response.text();
  return { response, text, body: JSON.parse(text) };
}

beforeEach(() => {
  clearBillingCache();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
  vi.stubEnv("OWNER_EMAIL", "owner@example.test");
  vi.stubEnv("SUPABASE_URL", "https://auth.example.test");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
  vi.stubEnv("OPENAI_API_KEY", CHAT_KEY);
  vi.stubEnv("OPENAI_ADMIN_KEY", ADMIN_KEY);
  vi.stubEnv("OPENAI_PROJECT_ID", PROJECT);
  auth.user = { id: "owner-id", email: "owner@example.test", email_confirmed_at: "2026-01-01" };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("owner-only access", () => {
  it("refuses signed-out, non-owner and cross-origin requests before contacting OpenAI", async () => {
    const { fetchMock } = openai({});
    expect(
      (await GET({ request: new Request("https://app.example.test/api/billing") })).status,
    ).toBe(401);
    expect((await GET({ request: ownerRequest({ Origin: "https://evil.example" }) })).status).toBe(
      403,
    );
    auth.user = { id: "x", email: "intruder@example.test", email_confirmed_at: "2026-01-01" };
    expect((await GET({ request: ownerRequest() })).status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks the owner on every request, even when billing is cached", async () => {
    openai({});
    expect((await billing()).body.status).toBe("connected");
    auth.user = { id: "x", email: "intruder@example.test", email_confirmed_at: "2026-01-01" };
    const second = await GET({ request: ownerRequest() });
    expect(second.status).toBe(403);
    expect(await second.text()).not.toContain("1.42");
  });
});

describe("configuration", () => {
  it.each([
    ["no Admin key", { OPENAI_ADMIN_KEY: "" }],
    ["no project id", { OPENAI_PROJECT_ID: "" }],
    ["an invalid project id", { OPENAI_PROJECT_ID: "org_whole_organization" }],
  ])("makes no OpenAI request with %s", async (_label, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const { fetchMock } = openai({});
    const { body } = await billing();
    expect(body.status).toBe("not_configured");
    expect(body.costs).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("project-scoped billing", () => {
  it("verifies the project, filters every data request to it, and returns only safe aggregates", async () => {
    const { calls } = openai({});
    const { response, body, text } = await billing();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body).toMatchObject({
      status: "connected",
      projectName: "Usta AI",
      currency: "usd",
      costs: [{ date: "2026-12-16", lineItem: "gpt-6.2-sol, input", amount: 1.42 }],
      usage: [{ model: "gpt-6.2-sol", inputTokens: 5000, outputTokens: 800, requests: 7 }],
    });

    // 1. Project lookup in the Admin key's organization, then costs and usage.
    expect(calls.map((call) => call.url.pathname)).toEqual([
      `/v1/organization/projects/${PROJECT}`,
      "/v1/organization/costs",
      "/v1/organization/usage/completions",
    ]);
    for (const call of calls) {
      expect(call.url.origin).toBe("https://api.openai.com");
      expect(call.authorization).toBe(`Bearer ${ADMIN_KEY}`);
    }
    // 2. Every Costs and Usage request is filtered to the project — never organization-wide.
    for (const call of calls.slice(1)) {
      expect(call.url.searchParams.getAll("project_ids")).toEqual([PROJECT]);
      expect(call.url.searchParams.getAll("group_by")).toContain("project_id");
      expect(call.url.searchParams.get("bucket_width")).toBe("1d");
      expect(call.url.searchParams.get("start_time")).toBe(String(Date.UTC(2026, 10, 17) / 1000));
      expect(call.url.searchParams.get("end_time")).toBe(String(Date.UTC(2026, 11, 17) / 1000));
    }
    expect(calls[1]!.url.searchParams.getAll("group_by")).toEqual(["project_id", "line_item"]);
    expect(calls[2]!.url.searchParams.getAll("group_by")).toEqual(["project_id", "model"]);

    // 3. Nothing secret or raw reaches the browser.
    for (const secret of [
      ADMIN_KEY,
      CHAT_KEY,
      PROJECT,
      "organization.costs.result",
      "num_model_requests",
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it("follows pagination with the same project filter", async () => {
    let costCalls = 0;
    const { calls } = openai({
      costs: () =>
        json(costCalls++ === 0 ? { ...COSTS_OK, has_more: true, next_page: "cursor_2" } : COSTS_OK),
    });
    const { body } = await billing();
    expect(body.costs[0].amount).toBeCloseTo(2.84);
    const costRequests = calls.filter((call) => call.url.pathname === "/v1/organization/costs");
    expect(costRequests).toHaveLength(2);
    expect(costRequests[1]!.url.searchParams.get("page")).toBe("cursor_2");
    expect(costRequests[1]!.url.searchParams.getAll("project_ids")).toEqual([PROJECT]);
  });

  it("refuses endless pagination rather than showing a partial total", async () => {
    openai({ costs: () => json({ ...COSTS_OK, has_more: true, next_page: "again" }) });
    expect((await billing()).body.status).toBe("unavailable");
  });

  it("serves repeat requests from a short cache", async () => {
    const { fetchMock } = openai({});
    await billing();
    await billing();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("failing closed on scope", () => {
  it("hides all costs if any result belongs to another project", async () => {
    openai({
      costs: () =>
        json(
          page([
            { amount: { value: 1, currency: "usd" }, project_id: PROJECT, line_item: "a" },
            {
              amount: { value: 900, currency: "usd" },
              project_id: "proj_SomeoneElse",
              line_item: "b",
            },
          ]),
        ),
    });
    const { body, text } = await billing();
    expect(body.status).toBe("scope_unverified");
    expect(body.costs).toEqual([]);
    expect(text).not.toContain("900");
  });

  it("hides all costs if results are not tagged with a project", async () => {
    openai({
      costs: () => json(page([{ amount: { value: 50, currency: "usd" }, project_id: null }])),
    });
    expect((await billing()).body.status).toBe("scope_unverified");
  });

  it("hides everything if official usage is out of scope", async () => {
    openai({
      usage: () => json(page([{ project_id: "proj_SomeoneElse", model: "x", input_tokens: 1 }])),
    });
    const { body } = await billing();
    expect(body.status).toBe("scope_unverified");
    expect(body.costs).toEqual([]);
  });

  it("refuses a project lookup that does not match the configured project", async () => {
    openai({ project: () => json({ ...PROJECT_OK, id: "proj_Different01" }) });
    expect((await billing()).body.status).toBe("scope_unverified");
  });

  it("refuses an archived project", async () => {
    const { calls } = openai({ project: () => json({ ...PROJECT_OK, status: "archived" }) });
    expect((await billing()).body.status).toBe("project_archived");
    expect(calls).toHaveLength(1);
  });
});

describe("OpenAI errors", () => {
  it.each([
    [401, "permission_denied"],
    [403, "permission_denied"],
    [404, "project_not_found"],
    [429, "rate_limited"],
    [500, "unavailable"],
    [503, "unavailable"],
  ])(
    "maps a project lookup %i to %s without calling the billing endpoints",
    async (status, expected) => {
      const { calls } = openai({
        project: () => json({ error: { message: `upstream detail ${ADMIN_KEY}` } }, status),
      });
      const { response, body, text } = await billing();
      expect(response.status).toBe(200);
      expect(body.status).toBe(expected);
      expect(body.message).toBeTruthy();
      expect(text).not.toContain("upstream detail");
      expect(text).not.toContain(ADMIN_KEY);
      expect(calls).toHaveLength(1);
    },
  );

  it("maps a costs permission error and a network failure", async () => {
    openai({ costs: () => json({}, 403) });
    expect((await billing()).body.status).toBe("permission_denied");
    clearBillingCache();
    openai({
      costs: () => {
        throw new TypeError("network down");
      },
    });
    expect((await billing()).body.status).toBe("unavailable");
  });

  it("treats malformed responses as unavailable", async () => {
    openai({ costs: () => new Response("<html>not json</html>", { status: 200 }) });
    expect((await billing()).body.status).toBe("unavailable");
    clearBillingCache();
    openai({ costs: () => json({ object: "page" }) });
    expect((await billing()).body.status).toBe("unavailable");
  });

  it("still shows costs when only the official usage request fails", async () => {
    openai({ usage: () => json({}, 500) });
    const { body } = await billing();
    expect(body.status).toBe("connected");
    expect(body.usage).toBeNull();
    expect(body.costs).toHaveLength(1);
  });

  it("returns zero charges as real data, not an error", async () => {
    openai({ costs: () => json(page([])), usage: () => json(page([])) });
    const { body } = await billing();
    expect(body).toMatchObject({ status: "connected", costs: [], usage: [] });
  });
});
