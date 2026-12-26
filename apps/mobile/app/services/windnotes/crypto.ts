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
import Sodium, { type Cipher } from "@ammarahmed/react-native-sodium";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { Buffer } from "buffer";
import * as Keychain from "react-native-keychain";
import { NativeModules, Platform } from "react-native";
import "react-native-get-random-values";

export const KEY_FILE = "notes-vault-key.json";
const SERVICE = "windnotes.webdav.v1";
const OPTIONS = {
  accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  securityLevel: Keychain.SECURITY_LEVEL.SECURE_SOFTWARE
};
export type DataKey = { key: string; salt: string };
export type RemoteCredentials = {
  protocol?: import("./remote").StorageProtocol;
  url: string;
  username: string;
  password: string;
  path?: string;
  hostKeyFingerprint?: string;
};
export type Connection = { credentials: RemoteCredentials; key: DataKey; vaultId: string };
const FORMAT = "windnotes-key-v1";
const LEGACY_KDF = "sodium-deriveKey-v1";
const KDF = "argon2id-v1";
const vaultNative = NativeModules.WindnotesPairing as undefined | {
  deriveVaultKey(passphrase: string, salt: string): Promise<string>;
};

async function deriveWrappingKey(kdf: typeof KDF | typeof LEGACY_KDF, passphrase: string, salt: string): Promise<DataKey> {
  const derived = kdf === LEGACY_KDF
    ? await Sodium.deriveKey(passphrase, salt)
    : vaultNative?.deriveVaultKey
      ? { key: await vaultNative.deriveVaultKey(passphrase, salt), salt }
      : undefined;
  if (!derived || typeof derived.key !== "string" || typeof derived.salt !== "string")
    throw new Error("Could not derive the vault wrapping key.");
  return { key: derived.key, salt: derived.salt };
}

export function digest(value: string) {
  return bytesToHex(sha256(Buffer.from(value, "utf8")));
}
export function randomToken(size = 32) {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(size))).toString("base64");
}
export function isDataKey(value: unknown): value is DataKey {
  const item = value as DataKey | undefined;
  return typeof item?.key === "string" && typeof item.salt === "string" &&
    /^[A-Za-z0-9+/_-]+={0,2}$/.test(item.key) && /^[A-Za-z0-9+/_-]+={0,2}$/.test(item.salt) &&
    Buffer.from(item.key, "base64").length === 32 && Buffer.from(item.salt, "base64").length === 16;
}
export function vaultId(key: DataKey) { return digest(`windnotes-vault-v1:${key.key}`); }
export async function seal(key: DataKey, value: unknown) {
  return { ...await Sodium.encrypt(key, { type: "plain", data: JSON.stringify(value) }), format: "base64" as const };
}
export async function unseal(key: DataKey, cipher: unknown): Promise<unknown> {
  if (!isCipher(cipher)) throw new Error("Invalid encrypted Windnotes object.");
  return JSON.parse(await Sodium.decrypt(key, { ...cipher, output: "plain" }));
}
function isCipher(value: unknown): value is Cipher {
  const item = value as Cipher | undefined;
  return item?.format === "base64" && typeof item.cipher === "string" && typeof item.iv === "string" && typeof item.salt === "string";
}
export function parseKeyFile(raw: string) {
  if (raw.length > 8192) throw new Error("The vault key file is invalid.");
  const file = JSON.parse(raw) as { format?: string; kdf?: string; id?: string; wrapped?: unknown };
  if (file?.format !== FORMAT || (file.kdf !== KDF && file.kdf !== LEGACY_KDF) || typeof file.id !== "string" || !/^[0-9a-f]{64}$/.test(file.id) || !isCipher(file.wrapped))
    throw new Error("The vault key file has an invalid or unsupported format.");
  return { id: file.id, kdf: file.kdf, wrapped: file.wrapped };
}
export async function createKeyFile(passphrase: string) {
  if (passphrase.length < 12 || passphrase.length > 1024)
    throw new Error("Use a separate, strong sync passphrase of 12–1024 characters.");
  const key = { key: randomToken(), salt: randomToken(16) };
  const kdf = Platform.OS === "android" ? KDF : LEGACY_KDF;
  const wrappingKey = await deriveWrappingKey(kdf, passphrase, randomToken(16));
  if (!isDataKey(wrappingKey)) throw new Error("Could not derive the vault wrapping key.");
  const id = vaultId(key);
  const wrapped = await seal(wrappingKey, { format: FORMAT, key });
  return { key, id, raw: JSON.stringify({ format: FORMAT, kdf, id, wrapped }) };
}
export async function unlockKeyFile(raw: string, passphrase: string) {
  const file = parseKeyFile(raw);
  if (!passphrase || passphrase.length > 1024) throw new Error("Enter your sync passphrase.");
  if (file.kdf === KDF && !vaultNative?.deriveVaultKey)
    throw new Error("Argon2id vaults require WindNotes for Android in this build.");
  try {
    const wrappingKey = await deriveWrappingKey(file.kdf as typeof KDF | typeof LEGACY_KDF, passphrase, file.wrapped.salt);
    if (!isDataKey(wrappingKey)) throw new Error();
    const value = await unseal(wrappingKey, file.wrapped) as { format?: string; key?: unknown };
    if (value?.format !== FORMAT || !isDataKey(value.key) || vaultId(value.key) !== file.id) throw new Error();
    return { key: value.key, id: file.id };
  } catch {
    throw new Error("Incorrect sync passphrase or damaged vault key file.");
  }
}
export async function saveConnection(connection: Connection) {
  await Keychain.setInternetCredentials(SERVICE, "windnotes", JSON.stringify(connection), OPTIONS);
}
export async function loadConnection(): Promise<Connection | undefined> {
  const item = await Keychain.getInternetCredentials(SERVICE);
  if (!item) return;
  try {
    const value = JSON.parse(item.password) as Connection;
    if (!isDataKey(value?.key) || value.vaultId !== vaultId(value.key) ||
        typeof value.credentials?.url !== "string" || typeof value.credentials.username !== "string" ||
        typeof value.credentials.password !== "string") throw new Error();
    return value;
  } catch {
    throw new Error("The on-device sync credentials could not be read. Reconnect with the sync passphrase.");
  }
}
export async function forgetConnection() {
  await Keychain.resetInternetCredentials(SERVICE);
}
