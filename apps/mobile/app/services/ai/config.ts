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

import { isLocalEndpoint, OpenAICompatibleProvider } from "@windnotes/ai";
import * as Keychain from "react-native-keychain";
import { db } from "../../common/database";

export type AIProviderKind = "remote" | "local";

/** How much of the vault the AI may read. Defaults to the current note only. */
export type AIAccessLevel = "note" | "selected" | "vault";

export type AISettings = {
  provider: AIProviderKind;
  baseUrl: string;
  model: string;
  embeddingModel?: string;
  access: AIAccessLevel;
};

export const AI_SETTINGS_KEY = "windnotes.ai.settings";
export const DEFAULT_LOCAL_BASE_URL = "http://localhost:11434/v1";
const KEYCHAIN_SERVICE = "windnotes.ai.credentials.v1";
const KEYCHAIN_OPTIONS = {
  accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  securityLevel: Keychain.SECURITY_LEVEL.SECURE_SOFTWARE
};

export const defaultAISettings = (): AISettings => ({
  provider: "remote",
  baseUrl: "",
  model: "",
  embeddingModel: undefined,
  access: "note"
});

/** Loads the non-secret AI configuration from the encrypted database. */
export async function getAISettings(): Promise<AISettings> {
  const saved = (await db.config().getItem(AI_SETTINGS_KEY)) as Partial<AISettings> | undefined;
  return { ...defaultAISettings(), ...(saved || {}) };
}

export async function saveAISettings(settings: AISettings) {
  await db.config().setItem(AI_SETTINGS_KEY, settings);
}

/** The API key lives only in the OS secure storage, never in the database. */
export async function getAIApiKey(): Promise<string | undefined> {
  try {
    const item = await Keychain.getInternetCredentials(KEYCHAIN_SERVICE);
    return item ? item.password || undefined : undefined;
  } catch {
    return undefined;
  }
}

export async function saveAIApiKey(key: string) {
  const value = key.trim();
  if (value) {
    await Keychain.setInternetCredentials(KEYCHAIN_SERVICE, "windnotes-ai", value, KEYCHAIN_OPTIONS);
  } else {
    await clearAICredentials();
  }
}

export async function clearAICredentials() {
  try {
    await Keychain.resetInternetCredentials(KEYCHAIN_SERVICE);
  } catch {
    /* nothing stored */
  }
}

/**
 * Creates the provider. Plain HTTP is only accepted for localhost-like hosts,
 * which matches what Android permits for cleartext traffic.
 */
export function createAIProvider(settings: AISettings, apiKey?: string) {
  return new OpenAICompatibleProvider({
    baseUrl: settings.baseUrl,
    apiKey: settings.provider === "local" ? undefined : apiKey,
    insecureEndpoints: "allow-local"
  });
}

/** True when requests stay on this device (or an emulator host). */
export function isLocalAI(settings: AISettings): boolean {
  if (!settings.baseUrl) return settings.provider === "local";
  try {
    return isLocalEndpoint(settings.baseUrl);
  } catch {
    return false;
  }
}

export function isAIConfigured(settings: AISettings): boolean {
  return !!settings.baseUrl.trim() && !!settings.model.trim();
}
