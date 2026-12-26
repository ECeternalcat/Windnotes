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

export const AI_ERROR_CODES = [
  "notConfigured",
  "invalidConfiguration",
  "authenticationFailed",
  "modelUnavailable",
  "rateLimited",
  "contextTooLarge",
  "networkUnavailable",
  "endpointUnavailable",
  "insecureEndpoint",
  "embeddingUnavailable",
  "contentLocked",
  "excludedFromAI",
  "indexLocked",
  "indexCorrupted",
  "cancelled",
  "timeout",
  "unsupportedCapability",
  "invalidResponse",
  "emptyContent",
  "unknown"
] as const;

export type AIErrorCode = (typeof AI_ERROR_CODES)[number];

export class AIError extends Error {
  readonly code: AIErrorCode;
  readonly status?: number;
  readonly cause?: unknown;

  constructor(
    code: AIErrorCode,
    message: string,
    options?: { cause?: unknown; status?: number }
  ) {
    super(message);
    this.name = "AIError";
    this.code = code;
    this.status = options?.status;
    this.cause = options?.cause;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isAIError(value: unknown): value is AIError {
  return (
    !!value &&
    typeof value === "object" &&
    (value as AIError).name === "AIError" &&
    typeof (value as AIError).code === "string"
  );
}

export type AIRequestContext = "chat" | "models" | "embeddings";

/**
 * Maps an HTTP status returned by an OpenAI-compatible endpoint to a stable
 * error code. The body is only inspected for known context-length errors.
 */
export function classifyStatus(
  status: number,
  context: AIRequestContext,
  body?: string
): AIErrorCode {
  const text = (body || "").toLowerCase();
  if (
    status === 413 ||
    (status === 400 &&
      (text.includes("context length") ||
        text.includes("context window") ||
        text.includes("too many tokens") ||
        text.includes("maximum context")))
  )
    return "contextTooLarge";
  switch (status) {
    case 401:
    case 402:
    case 403:
      return "authenticationFailed";
    case 404:
      return context === "models" ? "endpointUnavailable" : "modelUnavailable";
    case 408:
      return "timeout";
    case 429:
      return "rateLimited";
    default:
      return status >= 500 ? "endpointUnavailable" : "invalidResponse";
  }
}

function isAbortError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  if (name === "AbortError" || name === "TimeoutError") return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /abort/i.test(message);
}

/**
 * Normalizes any thrown value into an AIError. Network level failures get a
 * stable code so the UI never has to show raw transport exceptions.
 */
export function toAIError(
  error: unknown,
  fallback: AIErrorCode = "unknown"
): AIError {
  if (isAIError(error)) return error;
  if (isAbortError(error)) {
    return new AIError("cancelled", "The AI request was cancelled.", {
      cause: error
    });
  }
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (error instanceof TypeError || /network request failed/i.test(message)) {
    return new AIError("networkUnavailable", "The AI endpoint could not be reached.", {
      cause: error
    });
  }
  if (error instanceof Error) {
    return new AIError(fallback, error.message || "The AI request failed.", {
      cause: error
    });
  }
  return new AIError(fallback, "The AI request failed.", { cause: error });
}

/**
 * Extracts a short provider error message from an error response body. The
 * body is trimmed to keep dialogs readable and never contains the API key.
 */
export function providerErrorMessage(
  body: string | undefined,
  status: number
): string {
  const fallback = `The AI provider returned HTTP ${status}.`;
  if (!body) return fallback;
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    const error = json.error as string | { message?: unknown } | undefined;
    const candidates = [
      typeof error === "string" ? error : undefined,
      typeof error === "object" && error !== null && typeof error.message === "string"
        ? error.message
        : undefined,
      typeof json.message === "string" ? json.message : undefined
    ];
    const message = candidates.find((value) => !!value && value.trim());
    return message ? message.slice(0, 300) : fallback;
  } catch {
    return body.slice(0, 200).trim() || fallback;
  }
}
