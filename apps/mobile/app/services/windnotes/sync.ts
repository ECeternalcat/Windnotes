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
import RNFetchBlob from "react-native-blob-util";
import type { NoteVersion } from "@notesnook/core";
import { db } from "../../common/database";
import { createCacheDir, exists as localAttachmentExists, getCachePathForFile } from "../../common/filesystem/io";
import { ABYTES } from "../../common/filesystem/utils";
import {
  createKeyFile, unlockKeyFile, saveConnection, loadConnection, forgetConnection,
  type Connection, type DataKey, KEY_FILE, parseKeyFile, vaultId
} from "./crypto";
import type { RemoteStorage } from "./remote";
import { createRemoteStorage, type StorageProtocol } from "./remote";

const ROOT = "windnotes/v1";
export type Settings = { protocol: StorageProtocol; url: string; username: string; path: string; hostKeyFingerprint?: string; vaultId?: string };
export type ConfiguredSettings = Settings & { password: string };
let unlockedKey: DataKey | undefined;
export function isRemoteUnlocked() { return unlockedKey !== undefined; }
export async function getRemoteSettings(): Promise<Settings | undefined> {
  const saved = await db.config().getItem("windnotes.remote") as Settings | undefined;
  if (saved) return { ...saved, protocol: saved.protocol ?? "webdav" };
}
type EncryptedVersion = { format: "windnotes-version-v1"; id: string; noteId: string; parentVersionId: string | null; dateCreated: number; contentHash: string; cipher: Cipher };
type VersionIndexRow = { id: string; noteId: string; parentVersionId: string | null; dateCreated: number; contentHash: string; attachmentHashes?: string };
type RemoteAttachmentMetadata = {
  hash: string; hashType: string; filename: string; mimeType: string; size: number;
  iv: string; salt: string; alg: string; chunkSize: number; key: unknown;
};
type EncryptedAttachment = { format: "windnotes-attachment-v1"; hash: string; metadata: Cipher; file: string };
const MAX_REMOTE_ATTACHMENT_JSON = 128_000_000;
let remoteProvider: (settings: ConfiguredSettings) => RemoteStorage = (settings) => createRemoteStorage(settings.protocol, settings);
async function remoteFor(settings: Settings) {
  const connection = await loadConnection();
  if (!matchesConnection(settings, connection))
    throw new Error("Reconnect to remote storage to unlock the saved credentials.");
  return remoteProvider({ ...settings, password: connection.credentials.password });
}
export function setRemoteProvider(provider: (settings: ConfiguredSettings) => RemoteStorage) { remoteProvider = provider; }
function safePath(path: string) {
  const parts = path.trim().replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (parts.some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === "..")) throw new Error("Vault path may contain only letters, digits, dot, underscore, and dash.");
  return parts.join("/");
}
function keyFilePath(path: string) { const base = safePath(path); return `${base ? `${base}/` : ""}${KEY_FILE}`; }
function remoteRoot(path: string) { const base = safePath(path); return base ? `${base}/v1` : ROOT; }
function versionPath(root: string, id: string) { return `${root}/versions/${encodeURIComponent(id)}.json`; }
function attachmentPath(root: string, hash: string) { return `${root}/attachments/${hash.slice(0, 2)}/${hash}.json`; }
function encryptText(key: DataKey, data: string) { return Sodium.encrypt(key, { type: "plain", data }); }
function decryptText(key: DataKey, cipher: Cipher) { return Sodium.decrypt(key, { ...cipher, output: "plain" }); }
async function uploadAttachment(remote: RemoteStorage, root: string, key: DataKey, hash: string) {
  const attachment = await db.attachments.attachment(hash);
  if (!attachment || !(await localAttachmentExists(hash))) return false;
  const attachmentKey = await db.attachments.decryptKey(attachment.key);
  if (!attachmentKey) return false;
  const file = await RNFetchBlob.fs.readFile(await getCachePathForFile(hash), "base64");
  if (!/^[A-Za-z0-9_-]+$/.test(hash) || hash !== attachment.hash) throw new Error(`Invalid attachment hash: ${hash}`);
  const metadata: RemoteAttachmentMetadata = {
    hash: attachment.hash, hashType: attachment.hashType, filename: attachment.filename,
    mimeType: attachment.mimeType, size: attachment.size, iv: attachment.iv,
    salt: attachment.salt, alg: attachment.alg, chunkSize: attachment.chunkSize,
    key: attachmentKey
  };
  const envelope: EncryptedAttachment = {
    format: "windnotes-attachment-v1", hash,
    metadata: await encryptText(key, JSON.stringify(metadata)), file
  };
  await remote.ensureDirectory(`${root}/attachments/${hash.slice(0, 2)}`);
  return remote.write(attachmentPath(root, hash), JSON.stringify(envelope), true);
}
function validAttachmentMetadata(value: unknown, hash: string): value is RemoteAttachmentMetadata {
  const item = value as Partial<RemoteAttachmentMetadata> | undefined;
  return !!item && item.hash === hash && typeof item.hashType === "string" &&
    typeof item.filename === "string" && typeof item.mimeType === "string" &&
    typeof item.size === "number" && Number.isSafeInteger(item.size) && item.size >= 0 &&
    typeof item.iv === "string" && typeof item.salt === "string" &&
    typeof item.alg === "string" && typeof item.chunkSize === "number" && Number.isSafeInteger(item.chunkSize) && item.chunkSize > 0 &&
    !!item.key && typeof item.key === "object";
}
async function downloadAttachment(remote: RemoteStorage, root: string, key: DataKey, hash: string) {
  if (await localAttachmentExists(hash)) return false;
  const raw = await remote.read(attachmentPath(root, hash));
  if (!raw) throw new Error(`Remote attachment is missing: ${hash}`);
  if (raw.length > MAX_REMOTE_ATTACHMENT_JSON) throw new Error(`Remote attachment is too large: ${hash}`);
  let envelope: EncryptedAttachment;
  try { envelope = JSON.parse(raw) as EncryptedAttachment; }
  catch { throw new Error(`Invalid encrypted attachment file: ${hash}`); }
  if (envelope?.format !== "windnotes-attachment-v1" || envelope.hash !== hash || !envelope.metadata || typeof envelope.file !== "string")
    throw new Error(`Invalid encrypted attachment file: ${hash}`);
  let metadata: RemoteAttachmentMetadata;
  try { metadata = JSON.parse(await decryptText(key, envelope.metadata)) as RemoteAttachmentMetadata; }
  catch { throw new Error(`Could not decrypt remote attachment metadata: ${hash}`); }
  if (!validAttachmentMetadata(metadata, hash)) throw new Error(`Encrypted attachment metadata failed validation: ${hash}`);
  const encodedLength = envelope.file.replace(/=+$/, "").length;
  const decodedLength = Math.floor(encodedLength * 3 / 4);
  const encryptedSize = metadata.size + Math.ceil(metadata.size / metadata.chunkSize) * ABYTES;
  if (decodedLength !== encryptedSize) throw new Error(`Downloaded attachment failed size validation: ${hash}`);
  await createCacheDir();
  await RNFetchBlob.fs.writeFile(await getCachePathForFile(hash), envelope.file, "base64");
  await db.attachments.add({ ...metadata, key: metadata.key as any });
  if (!(await localAttachmentExists(hash))) throw new Error(`Downloaded attachment failed size validation: ${hash}`);
  return true;
}
function matchesConnection(settings: Settings, connection: Connection | undefined): connection is Connection {
  if (!connection) return false;
  const credentials = connection.credentials;
  return (credentials.protocol ?? "webdav") === settings.protocol &&
    credentials.url === settings.url && credentials.username === settings.username &&
    (credentials.path === undefined || credentials.path === settings.path) &&
    credentials.hostKeyFingerprint === settings.hostKeyFingerprint &&
    (!settings.vaultId || connection.vaultId === settings.vaultId);
}

async function checkVaultBinding(id: string) {
  const expected = (await getRemoteSettings())?.vaultId ?? (unlockedKey && vaultId(unlockedKey));
  if (expected && id !== expected)
    throw new Error("This local vault is already linked to a different remote vault.");
}

async function saveVerifiedVault(settings: ConfiguredSettings, key: DataKey, id: string) {
  await checkVaultBinding(id);
  const { protocol, url, path, username, hostKeyFingerprint, password } = settings;
  await saveConnection({ credentials: { protocol, url, path, username, hostKeyFingerprint, password }, key, vaultId: id });
  await db.config().setItem("windnotes.remote", { protocol, url, path, username, hostKeyFingerprint, vaultId: id });
  unlockedKey = key;
}

/**
 * Checks the storage location and reports whether a vault key file already
 * exists there. Callers pick the flow from `existingId`: join when a key file
 * is present, create when it is not. The returned closures enforce that
 * precondition again before anything is written.
 */
export async function probeRemote(settings: ConfiguredSettings) {
  const input = settings.url.trim();
  const scheme = settings.protocol === "webdav" ? "https" : settings.protocol;
  const normalized: ConfiguredSettings = {
    ...settings,
    url: input.includes("://") ? input : `${scheme}://${input}`,
    path: safePath(settings.path),
    hostKeyFingerprint: settings.protocol === "sftp" ? settings.hostKeyFingerprint?.trim() : undefined
  };
  const storage = remoteProvider(normalized);
  await storage.list("");
  const path = keyFilePath(normalized.path);
  const raw = await storage.read(path);
  const existingId = raw === undefined ? undefined : parseKeyFile(raw).id;
  if (existingId) await checkVaultBinding(existingId);
  const readExisting = async (id: string) => {
    const file = await storage.read(path);
    if (file === undefined || parseKeyFile(file).id !== id)
      throw new Error("The remote vault key file is missing or changed. Recheck the storage location.");
    return file;
  };
  return {
    existingId,
    async create(passphrase: string) {
      if (existingId || (await getRemoteSettings())?.vaultId || unlockedKey)
        throw new Error("A vault already exists or this device is already linked. Join the existing vault instead.");
      const made = await createKeyFile(passphrase);
      await storage.ensureDirectory(normalized.path);
      if (!await storage.write(path, made.raw, true))
        throw new Error("A vault key file already exists. Recheck the location and choose Join.");
      return async (confirmation: string) => {
        const verified = await unlockKeyFile(await readExisting(made.id), confirmation);
        if (verified.key.key !== made.key.key || verified.key.salt !== made.key.salt)
          throw new Error("The uploaded vault key did not match the created key.");
        await saveVerifiedVault(normalized, verified.key, verified.id);
      };
    },
    async join(passphrase: string) {
      if (!existingId) throw new Error("No vault key file exists at this location.");
      const verified = await unlockKeyFile(await readExisting(existingId), passphrase);
      await saveVerifiedVault(normalized, verified.key, verified.id);
    },
    async joinWithKey(key: DataKey) {
      if (!existingId || vaultId(key) !== existingId)
        throw new Error("The pairing response is for a different vault.");
      await readExisting(existingId);
      await saveVerifiedVault(normalized, key, existingId);
    }
  };
}

export function getUnlockedVaultKey() {
  return dataKey();
}
export async function lockRemote() {
  unlockedKey = undefined;
  await forgetConnection();
}
export async function unlockStoredRemoteKey() {
  unlockedKey = undefined;
  const settings = await getRemoteSettings();
  if (!settings) return;
  await db.config().removeItem("windnotes.dataKey");
  const connection = await loadConnection();
  if (matchesConnection(settings, connection)) {
    if (!settings.vaultId)
      await db.config().setItem("windnotes.remote", { ...settings, vaultId: connection.vaultId });
    unlockedKey = connection.key;
  }
}
function dataKey() {
  if (!unlockedKey) throw new Error("Unlock the remote vault with the sync passphrase first.");
  return unlockedKey;
}

export async function syncRemote() {
  const settings = await getRemoteSettings();
  if (!settings) return { uploaded: 0, downloaded: 0, branches: [] as string[] };
  const remote = await remoteFor(settings);
  const key = dataKey();
  const keyFile = await remote.read(keyFilePath(settings.path));
  if (keyFile === undefined || parseKeyFile(keyFile).id !== vaultId(key))
    throw new Error("The remote vault key file is missing or does not match this device.");
  const root = remoteRoot(settings.path);
  const prefix = `${root}/versions`;
  await remote.ensureDirectory(root);
  await remote.ensureDirectory(prefix);
  const entries = await remote.list(prefix);
  const remoteIds = new Map<string, string>();
  for (const entry of entries) {
    const match = entry.path.match(/\/([^/]+)\.json$/);
    if (!match) continue;
    let id: string;
    try { id = decodeURIComponent(match[1]); } catch { throw new Error("Malformed remote version filename."); }
    if (!/^[A-Za-z0-9_-]+_[A-Za-z0-9_-]+$/.test(id) || remoteIds.has(id)) throw new Error("Invalid or duplicate remote version ID.");
    remoteIds.set(id, entry.path);
  }
  const localRows = await db.noteHistory.versionIndex() as VersionIndexRow[];
  const localIds = new Set(localRows.map((row) => row.id));
  let uploaded = 0, downloaded = 0, attachmentsUploaded = 0, attachmentsDownloaded = 0;
  const localVersions = new Map<string, NoteVersion>();
  const attachmentHashes = new Set<string>();
  for (const row of localRows) {
    const version = await db.noteHistory.version(row.id);
    // The remote format only supports versions that can be opened on a new device.
    if (!version || typeof version.data !== "string") continue;
    localVersions.set(row.id, version);
    for (const hash of version.attachments) attachmentHashes.add(hash);
    if (remoteIds.has(row.id)) continue;
    const cipher = await encryptText(key, JSON.stringify(version));
    const envelope: EncryptedVersion = { format: "windnotes-version-v1", id: version.id, noteId: version.noteId, parentVersionId: version.parentVersionId, dateCreated: version.dateCreated, contentHash: version.contentHash, cipher };
    if (await remote.write(versionPath(root, row.id), JSON.stringify(envelope), true)) uploaded++;
  }
  for (const hash of attachmentHashes) {
    if (await uploadAttachment(remote, root, key, hash)) attachmentsUploaded++;
  }
  for (const [id, path] of remoteIds) {
    if (localIds.has(id)) continue;
    const raw = await remote.read(path);
    if (!raw || raw.length > 16_000_000) throw new Error("Remote version is missing or too large.");
    let envelope: EncryptedVersion;
    try { envelope = JSON.parse(raw) as EncryptedVersion; }
    catch { throw new Error(`Invalid encrypted version file: ${path}`); }
    if (envelope?.format !== "windnotes-version-v1" || envelope.id !== id || !envelope.cipher || typeof envelope.cipher !== "object") throw new Error(`Invalid encrypted version file: ${path}`);
    let version: NoteVersion;
    try { version = JSON.parse(await decryptText(key, envelope.cipher)) as NoteVersion; }
    catch { throw new Error(`Could not decrypt remote version: ${path}`); }
    if (!version || typeof version !== "object" || !/^[\w-]+_[\w-]+$/.test(version.id) || !/^[\w-]+$/.test(version.noteId) || !Array.isArray(version.attachments) || typeof version.title !== "string" || (version.type !== "tiptap" && version.type !== "tiny") || typeof version.data !== "string" || version.id !== envelope.id || version.noteId !== envelope.noteId || version.parentVersionId !== envelope.parentVersionId || version.dateCreated !== envelope.dateCreated || version.contentHash !== envelope.contentHash || await db.noteHistory.hashVersion(version) !== version.contentHash)
      throw new Error(`Encrypted version failed integrity validation: ${path}`);
    await db.transaction(async (tx: typeof db) => tx.noteHistory.insertVersion(version));
    localIds.add(version.id);
    downloaded++;
  }
  const all = await db.noteHistory.versionIndex() as VersionIndexRow[];
  for (const row of all) {
    const version = localVersions.get(row.id) || await db.noteHistory.version(row.id);
    if (!version || typeof version.data !== "string") continue;
    for (const hash of version.attachments) attachmentHashes.add(hash);
  }
  for (const hash of attachmentHashes) {
    if (await downloadAttachment(remote, root, key, hash)) attachmentsDownloaded++;
  }
  const byNote = new Map<string, typeof all>();
  for (const row of all) byNote.set(row.noteId, [...(byNote.get(row.noteId) || []), row]);
  const branches: string[] = [];
  for (const [noteId, rows] of byNote) {
    const ids = new Set(rows.map((row) => row.id));
    const parentIds = new Set(rows.map((row) => row.parentVersionId).filter((id): id is string => !!id && ids.has(id)));
    const heads = rows.filter((row) => !parentIds.has(row.id));
    if (heads.length > 1) branches.push(noteId);
    heads.sort((a, b) => b.dateCreated - a.dateCreated || b.id.localeCompare(a.id));
    const chosen = heads[0];
    if (!chosen) continue;
    // A device with no local note can safely materialize the selected remote
    // head. Existing notes remain local branches until the user chooses one.
    if (!(await db.notes.exists(noteId)) && downloaded > 0) {
      const version = await db.noteHistory.version(chosen.id);
      if (!version || typeof version.data !== "string" || await db.notes.exists(noteId)) continue;
      await db.notes.add({ id: noteId, title: version.title, content: { type: version.type, data: version.data }, sessionId: `windnotes:${Date.now()}` }, { importing: true });
      for (const hash of version.attachments) {
        const attachment = await db.attachments.attachment(hash);
        if (attachment) await db.relations.add({ id: noteId, type: "note" }, { id: attachment.id, type: "attachment" });
      }
      await db.noteHistory.setCurrentVersion(noteId, chosen.id);
    }
  }
  return { uploaded, downloaded, attachmentsUploaded, attachmentsDownloaded, branches };
}
