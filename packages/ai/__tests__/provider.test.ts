/*
This file is part of the Notesnook project (https://notesnook.com/)

Copyright (C) 2023 Streetwriters (Private) Limited

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { describe, expect, it } from "vitest";
import { AIError } from "../src/errors";
import {
  isInsecureEndpoint,
  isLocalEndpoint,
  normalizeBaseUrl,
  OpenAICompatibleProvider,
  parseEndpoint,
  type FetchLike
} from "../src/provider";

type Route = { status?: number; body: unknown };

function mockFetch(route: Route, hook?: (url: string, init: Parameters<FetchLike>[1]) => void) {
  const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
  // A route without a `body` key is treated as the response body itself.
  const payload: unknown = "body" in route ? route.body : route;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    hook?.(url, init);
    if (init.signal?.aborted) {
      const error = new Error("aborted");
      error.name = "AbortError";
      throw error;
    }
    if (payload instanceof Error) throw payload;
    const bodyText = typeof payload === "string" ? payload : JSON.stringify(payload);
    return {
      ok: (route.status ?? 200) < 400,
      status: route.status ?? 200,
      text: async () => bodyText as string
    };
  };
  return { fetchImpl, calls };
}

const chatResponse = (content: unknown, finish_reason = "stop") => ({
  model: "test-model",
  choices: [{ message: { role: "assistant", content }, finish_reason }],
  usage: { prompt_tokens: 12, completion_tokens: 34 }
});

describe("endpoint normalization", () => {
  it("normalizes base urls", () => {
    expect(normalizeBaseUrl("https://api.example.com/v1/")).toBe("https://api.example.com/v1");
    expect(normalizeBaseUrl("api.example.com/v1")).toBe("https://api.example.com/v1");
    expect(normalizeBaseUrl("http://localhost:11434/v1")).toBe("http://localhost:11434/v1");
    expect(() => normalizeBaseUrl("   ")).toThrow(AIError);
    expect(() => normalizeBaseUrl("ftp://example.com")).toThrow(AIError);
    expect(() => normalizeBaseUrl("https://user:pass@example.com/v1")).toThrow(/credentials/i);
  });

  it("detects insecure and local endpoints", () => {
    expect(isInsecureEndpoint("http://192.168.1.5:11434/v1")).toBe(true);
    expect(isInsecureEndpoint("http://localhost:11434/v1")).toBe(false);
    expect(isInsecureEndpoint("https://api.example.com/v1")).toBe(false);
    expect(isLocalEndpoint("http://127.0.0.1:1234/v1")).toBe(true);
    expect(isLocalEndpoint("https://api.example.com/v1")).toBe(false);
    expect(parseEndpoint("http://[::1]:11434/v1").hostname).toBe("[::1]");
  });

  it("rejects plain http to non-local hosts by default", () => {
    expect(() => new OpenAICompatibleProvider({ baseUrl: "http://192.168.1.5:11434/v1" })).toThrow(/plain HTTP/);
    expect(() => new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1" })).not.toThrow();
    expect(
      () =>
        new OpenAICompatibleProvider({
          baseUrl: "http://192.168.1.5:11434/v1",
          insecureEndpoints: "allow-all"
        })
    ).not.toThrow();
    expect(
      () =>
        new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", insecureEndpoints: "deny" })
    ).toThrow(/plain HTTP/);
  });
});

describe("chat", () => {
  it("sends an OpenAI-compatible request and parses the answer", async () => {
    const { fetchImpl, calls } = mockFetch(chatResponse("Hello **world**"));
    const provider = new OpenAICompatibleProvider({
      baseUrl: "https://api.example.com/v1/",
      apiKey: "secret",
      fetch: fetchImpl
    });
    const response = await provider.chat({
      model: "gpt-test",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 100
    });
    expect(response).toEqual({
      content: "Hello **world**",
      model: "test-model",
      truncated: false,
      usage: { promptTokens: 12, completionTokens: 34 }
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.example.com/v1/chat/completions");
    expect(calls[0].init.headers.Authorization).toBe("Bearer secret");
    expect(JSON.parse(calls[0].init.body || "")).toEqual({
      model: "gpt-test",
      messages: [{ role: "user", content: "hi" }],
      stream: false,
      max_tokens: 100
    });
  });

  it("joins content parts and flags truncated answers", async () => {
    const { fetchImpl } = mockFetch(
      chatResponse([{ type: "text", text: "part one " }, { type: "text", text: "part two" }], "length")
    );
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    const response = await provider.chat({ model: "local", messages: [{ role: "user", content: "hi" }] });
    expect(response.content).toBe("part one part two");
    expect(response.truncated).toBe(true);
  });

  it("does not send an authorization header without an api key", async () => {
    const { fetchImpl, calls } = mockFetch(chatResponse("ok"));
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    await provider.chat({ model: "local", messages: [{ role: "user", content: "hi" }] });
    expect(calls[0].init.headers.Authorization).toBeUndefined();
  });

  it("maps provider errors to stable codes without leaking the key", async () => {
    const cases: Array<{ route: Route; code: string }> = [
      { route: { status: 401, body: { error: { message: "Incorrect API key provided" } } }, code: "authenticationFailed" },
      { route: { status: 404, body: { error: { message: "model not found" } } }, code: "modelUnavailable" },
      { route: { status: 429, body: { error: "rate limit" } }, code: "rateLimited" },
      { route: { status: 400, body: { error: { message: "context length exceeded" } } }, code: "contextTooLarge" },
      { route: { status: 500, body: "oops" }, code: "endpointUnavailable" },
      { route: { status: 200, body: "not json" }, code: "invalidResponse" },
      { route: { status: 200, body: chatResponse("") }, code: "emptyContent" },
      { route: { body: new TypeError("Network request failed") }, code: "networkUnavailable" }
    ];
    for (const { route, code } of cases) {
      const { fetchImpl } = mockFetch(route);
      const provider = new OpenAICompatibleProvider({ baseUrl: "https://api.example.com/v1", apiKey: "secret", fetch: fetchImpl });
      const error = await provider.chat({ model: "m", messages: [{ role: "user", content: "hi" }] }).catch((e) => e);
      expect(error).toBeInstanceOf(AIError);
      expect(error.code, JSON.stringify(route)).toBe(code);
      expect(error.message).not.toContain("secret");
    }
  });

  it("reports cancelled and timed out requests", async () => {
    const { fetchImpl } = mockFetch(chatResponse("late"), (url, init) => {
      init.signal?.dispatchEvent(new Event("abort"));
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    const controller = new AbortController();
    controller.abort();
    await expect(
      provider.chat({ model: "local", messages: [{ role: "user", content: "hi" }], signal: controller.signal })
    ).rejects.toMatchObject({ code: "cancelled" });

    const slow: FetchLike = (_url, init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        });
      });
    const timingOut = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: slow, timeoutMs: 5 });
    await expect(timingOut.chat({ model: "local", messages: [{ role: "user", content: "hi" }] })).rejects.toMatchObject({
      code: "timeout"
    });
  });

  it("validates configuration before calling the endpoint", async () => {
    const { fetchImpl, calls } = mockFetch(chatResponse("ok"));
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    await expect(provider.chat({ model: "", messages: [] })).rejects.toMatchObject({ code: "invalidConfiguration" });
    expect(calls).toHaveLength(0);
  });
});

describe("models and embeddings", () => {
  it("lists models and ignores malformed entries", async () => {
    const { fetchImpl } = mockFetch({ data: [{ id: "a" }, { id: "b", name: "Model B" }, { name: "broken" }, null] });
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    expect(await provider.listModels()).toEqual([
      { id: "a", label: undefined },
      { id: "b", label: "Model B" }
    ]);
  });

  it("restores embedding order and validates vectors", async () => {
    const { fetchImpl, calls } = mockFetch({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] }
      ]
    });
    const provider = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: fetchImpl });
    expect(await provider.embed(["first", "second"], "embed-model")).toEqual([
      [1, 0],
      [0, 1]
    ]);
    expect(calls[0].url).toBe("http://localhost:11434/v1/embeddings");
    expect(JSON.parse(calls[0].init.body || "")).toEqual({ model: "embed-model", input: ["first", "second"] });

    const { fetchImpl: short } = mockFetch({ data: [{ index: 0, embedding: [1, 0] }] });
    const incomplete = new OpenAICompatibleProvider({ baseUrl: "http://localhost:11434/v1", fetch: short });
    await expect(incomplete.embed(["first", "second"], "embed-model")).rejects.toMatchObject({ code: "invalidResponse" });
    await expect(incomplete.embed(["first"], "")).rejects.toMatchObject({ code: "invalidConfiguration" });
    expect(await incomplete.embed([], "embed-model")).toEqual([]);
  });
});
