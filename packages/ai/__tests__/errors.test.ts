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
import { AIError, classifyStatus, isAIError, providerErrorMessage, toAIError } from "../src/errors";

describe("classifyStatus", () => {
  it("maps authentication and rate limit statuses", () => {
    expect(classifyStatus(401, "chat")).toBe("authenticationFailed");
    expect(classifyStatus(403, "embeddings")).toBe("authenticationFailed");
    expect(classifyStatus(429, "chat")).toBe("rateLimited");
  });

  it("distinguishes missing models from missing endpoints", () => {
    expect(classifyStatus(404, "chat")).toBe("modelUnavailable");
    expect(classifyStatus(404, "models")).toBe("endpointUnavailable");
  });

  it("detects context length errors from the response body", () => {
    expect(classifyStatus(400, "chat", '{"error":{"message":"This model\'s maximum context length is 4096 tokens"}}')).toBe(
      "contextTooLarge"
    );
    expect(classifyStatus(413, "chat")).toBe("contextTooLarge");
    expect(classifyStatus(400, "chat", '{"error":{"message":"bad request"}}')).toBe("invalidResponse");
  });

  it("treats server errors as endpoint failures", () => {
    expect(classifyStatus(500, "chat")).toBe("endpointUnavailable");
    expect(classifyStatus(503, "models")).toBe("endpointUnavailable");
    expect(classifyStatus(408, "chat")).toBe("timeout");
  });
});

describe("toAIError", () => {
  it("keeps AIError instances", () => {
    const error = new AIError("cancelled", "stopped");
    expect(toAIError(error)).toBe(error);
    expect(isAIError(error)).toBe(true);
  });

  it("maps abort errors to cancelled", () => {
    const aborted = new Error("The operation was aborted.");
    aborted.name = "AbortError";
    expect(toAIError(aborted).code).toBe("cancelled");
  });

  it("maps network failures without exposing raw messages", () => {
    const error = toAIError(new TypeError("Network request failed"));
    expect(error.code).toBe("networkUnavailable");
    expect(error.message).toBe("The AI endpoint could not be reached.");
  });

  it("falls back to unknown for other values", () => {
    expect(toAIError("boom", "invalidResponse").code).toBe("invalidResponse");
    expect(toAIError(undefined).code).toBe("unknown");
  });
});

describe("providerErrorMessage", () => {
  it("extracts nested provider messages and trims them", () => {
    expect(providerErrorMessage('{"error":{"message":"Incorrect API key"}}', 401)).toBe("Incorrect API key");
    expect(providerErrorMessage('{"error":"quota exceeded"}', 429)).toBe("quota exceeded");
    expect(providerErrorMessage("x".repeat(1000), 500)).toHaveLength(200);
    expect(providerErrorMessage(undefined, 502)).toBe("The AI provider returned HTTP 502.");
  });
});
