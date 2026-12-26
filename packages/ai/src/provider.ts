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

import { AIError, classifyStatus, isAIError, providerErrorMessage, toAIError } from "./errors";
import type {
  AIChatRequest,
  AIChatResponse,
  AIModelInfo,
  AIProvider,
  EmbeddingProvider
} from "./types";

export type FetchResponseLike = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
};

export type FetchLike = (
  url: string,
  init: {
    method: "GET" | "POST";
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<FetchResponseLike>;

export type InsecureEndpointPolicy = "deny" | "allow-local" | "allow-all";

export type OpenAICompatibleConfig = {
  /** Base URL of an OpenAI-compatible API, with or without a trailing slash. */
  baseUrl: string;
  apiKey?: string;
  /**
   * Controls plain HTTP endpoints. Android only permits cleartext traffic to
   * local hosts, so the default allows HTTP for localhost-like hosts only.
   */
  insecureEndpoints?: InsecureEndpointPolicy;
  fetch?: FetchLike;
  /** Request timeout in milliseconds. Defaults to 120 seconds. */
  timeoutMs?: number;
};

const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "[::1]",
  "::1",
  "10.0.2.2",
  "host.docker.internal",
  "host.internal"
]);

const MAX_ERROR_BODY_LENGTH = 4096;

export type ParsedEndpoint = {
  secure: boolean;
  host: string;
  hostname: string;
  path: string;
  /** Host plus port, safe to show to the user. */
  displayHost: string;
};

/**
 * Parses an endpoint without relying on the global URL implementation so the
 * behaviour is identical on Hermes, Node and browsers.
 */
export function parseEndpoint(input: string): ParsedEndpoint {
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)/i.exec(input);
  if (!match) {
    throw new AIError("invalidConfiguration", "The AI endpoint address is invalid.");
  }
  const [, scheme, authority, rawPath] = match;
  if (authority.includes("@")) {
    throw new AIError(
      "invalidConfiguration",
      "Do not put credentials in the AI endpoint address."
    );
  }
  const hostname = authority.replace(/:\d+$/, "").toLowerCase();
  return {
    secure: scheme.toLowerCase() === "https",
    host: authority.toLowerCase(),
    hostname,
    path: rawPath.replace(/\/+$/, ""),
    displayHost: authority
  };
}

/** Normalizes a user supplied base URL; `https://` is assumed when missing. */
export function normalizeBaseUrl(input: string): string {
  let value = (input || "").trim();
  if (!value) {
    throw new AIError("invalidConfiguration", "The AI endpoint address is empty.");
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  const parsed = parseEndpoint(value);
  return `http${parsed.secure ? "s" : ""}://${parsed.host}${parsed.path}`;
}

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname);
}

/** True for plain HTTP endpoints that are not local to the device. */
export function isInsecureEndpoint(baseUrl: string): boolean {
  const parsed = parseEndpoint(normalizeBaseUrl(baseUrl));
  return !parsed.secure && !isLocalHost(parsed.hostname);
}

export function isLocalEndpoint(baseUrl: string): boolean {
  const parsed = parseEndpoint(normalizeBaseUrl(baseUrl));
  return isLocalHost(parsed.hostname);
}

function extractContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : ""
      )
      .join("");
  }
  return "";
}

function validateVector(value: unknown, index: number): number[] {
  if (!Array.isArray(value) || !value.length || value.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    throw new AIError(
      "invalidResponse",
      `The embedding response contains an invalid vector at index ${index}.`
    );
  }
  return value as number[];
}

/**
 * OpenAI-compatible chat, models and embeddings API client. Works with any
 * provider that implements the `/chat/completions`, `/models` and
 * `/embeddings` routes, including local servers such as Ollama or LM Studio.
 * The fetch implementation is injectable so the client can be tested and so
 * hosts can supply their own networking stack.
 */
export class OpenAICompatibleProvider implements AIProvider, EmbeddingProvider {
  readonly id = "openai-compatible";
  readonly capabilities = {
    chat: true,
    embeddings: true,
    streaming: false,
    listsModels: true
  } as const;

  readonly baseUrl: string;
  readonly endpoint: ParsedEndpoint;
  private readonly apiKey?: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(config: OpenAICompatibleConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl);
    this.endpoint = parseEndpoint(this.baseUrl);
    const policy = config.insecureEndpoints || "allow-local";
    if (!this.endpoint.secure) {
      if (policy === "deny" || (policy === "allow-local" && !isLocalHost(this.endpoint.hostname))) {
        throw new AIError(
          "insecureEndpoint",
          "This AI endpoint uses plain HTTP. Use HTTPS or a localhost endpoint."
        );
      }
    }
    this.apiKey = config.apiKey || undefined;
    this.fetchImpl =
      config.fetch ||
      ((url, init) =>
        fetch(url, init as unknown as Parameters<typeof fetch>[1]) as unknown as Promise<FetchResponseLike>);
    this.timeoutMs = config.timeoutMs || 120_000;
  }

  get host() {
    return this.endpoint.displayHost;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json"
    };
    if (this.apiKey) headers.Authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  private async request(
    path: string,
    method: "GET" | "POST",
    body: unknown,
    signal: AbortSignal | undefined,
    context: "chat" | "models" | "embeddings"
  ): Promise<unknown> {
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: this.headers(),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        throw new AIError(
          classifyStatus(response.status, context, text),
          providerErrorMessage(text.slice(0, MAX_ERROR_BODY_LENGTH), response.status),
          { status: response.status }
        );
      }
      try {
        return JSON.parse(text);
      } catch {
        throw new AIError(
          "invalidResponse",
          "The AI provider returned a response that could not be read."
        );
      }
    } catch (error) {
      if (isAIError(error)) throw error;
      if (timedOut) {
        throw new AIError("timeout", "The AI endpoint did not respond in time.", { cause: error });
      }
      if (signal?.aborted) {
        throw new AIError("cancelled", "The AI request was cancelled.", { cause: error });
      }
      throw toAIError(error, "endpointUnavailable");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    const json = (await this.request("/models", "GET", undefined, signal, "models")) as {
      data?: unknown;
    };
    const data = Array.isArray(json?.data) ? json.data : [];
    return data
      .map((item) => {
        const record = (item || {}) as { id?: unknown; name?: unknown };
        return {
          id: typeof record.id === "string" ? record.id : "",
          label: typeof record.name === "string" ? record.name : undefined
        };
      })
      .filter((model) => !!model.id);
  }

  async chat(request: AIChatRequest): Promise<AIChatResponse> {
    const { model, messages, temperature, maxTokens, signal } = request;
    if (!model) {
      throw new AIError("invalidConfiguration", "No AI model is selected.");
    }
    if (!messages.length) {
      throw new AIError("invalidConfiguration", "The AI request has no messages.");
    }
    const body: Record<string, unknown> = { model, messages, stream: false };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens) body.max_tokens = maxTokens;
    const json = (await this.request("/chat/completions", "POST", body, signal, "chat")) as {
      model?: unknown;
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
    };
    const choice = Array.isArray(json?.choices) ? json.choices[0] : undefined;
    const content = extractContent(choice?.message?.content).trim();
    if (!content) {
      throw new AIError("emptyContent", "The AI model returned an empty response.");
    }
    return {
      content,
      model: typeof json.model === "string" ? json.model : undefined,
      truncated: choice?.finish_reason === "length",
      usage: json.usage
        ? {
            promptTokens: Number(json.usage.prompt_tokens) || undefined,
            completionTokens: Number(json.usage.completion_tokens) || undefined
          }
        : undefined
    };
  }

  async embed(input: string[], model: string, signal?: AbortSignal): Promise<number[][]> {
    if (!model) {
      throw new AIError("invalidConfiguration", "No embedding model is selected.");
    }
    if (!input.length) return [];
    const json = (await this.request("/embeddings", "POST", { model, input }, signal, "embeddings")) as {
      data?: Array<{ index?: number; embedding?: unknown }>;
    };
    const data = Array.isArray(json?.data) ? [...json.data] : [];
    if (data.length !== input.length) {
      throw new AIError("invalidResponse", "The embedding response is incomplete.");
    }
    data.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return data.map((item, index) => validateVector(item.embedding, index));
  }
}
