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
import { desktop } from "../../common/desktop-bridge";
import { db } from "../../common/db";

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
const API_KEY_KEY = "windnotes.ai.key";
export const DEFAULT_LOCAL_BASE_URL = "http://localhost:11434/v1";

export const defaultAISettings = (): AISettings => ({
  provider: "remote",
  baseUrl: "",
  model: "",
  embeddingModel: undefined,
  access: "note"
});

/** Loads the non-secret AI configuration from the encrypted database. */
export async function getAISettings(): Promise<AISettings> {
  const saved = (await db.config().getItem(AI_SETTINGS_KEY)) as
    | Partial<AISettings>
    | undefined;
  return { ...defaultAISettings(), ...(saved || {}) };
}

export async function saveAISettings(settings: AISettings) {
  await db.config().setItem(AI_SETTINGS_KEY, settings);
}

export async function isAIKeyStorageAvailable(): Promise<boolean> {
  if (!desktop || !IS_DESKTOP_APP) return false;
  return desktop.safeStorage.isEncryptionAvailable.query();
}

/**
 * The API key is encrypted with the OS backed safe storage of the desktop
 * app before it is written to the database. It is never stored in plain text.
 */
export async function getAIApiKey(): Promise<string | undefined> {
  const blob = (await db.config().getItem(API_KEY_KEY)) as string | undefined;
  if (!blob) return undefined;
  if (!desktop || !(await isAIKeyStorageAvailable()))
    throw new Error("Secure API key storage is not available.");
  return desktop.safeStorage.decryptString.query(blob);
}

export async function saveAIApiKey(key: string): Promise<boolean> {
  const value = key.trim();
  if (!value) {
    await db.config().removeItem(API_KEY_KEY);
    return true;
  }
  if (!desktop || !(await isAIKeyStorageAvailable())) return false;
  const blob = await desktop.safeStorage.encryptString.query(value);
  await db.config().setItem(API_KEY_KEY, blob);
  return true;
}

export async function clearAICredentials() {
  await db.config().removeItem(API_KEY_KEY);
}

export async function hasStoredAIApiKey(): Promise<boolean> {
  return !!(await db.config().getItem(API_KEY_KEY));
}

/**
 * Creates the provider. Plain HTTP is only accepted for localhost-like hosts.
 */
export function createAIProvider(settings: AISettings, apiKey?: string) {
  return new OpenAICompatibleProvider({
    baseUrl: settings.baseUrl,
    apiKey: settings.provider === "local" ? undefined : apiKey,
    insecureEndpoints: "allow-local"
  });
}

/** True when requests stay on this device. */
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
