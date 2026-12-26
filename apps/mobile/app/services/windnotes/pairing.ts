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
import { NativeModules } from "react-native";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { Buffer } from "buffer";
import { cleanSingle, openCamera } from "react-native-image-crop-picker";
import { type DataKey, isDataKey, vaultId } from "./crypto";

/**
 * QR vault pairing.
 *
 * The new device creates a short-lived single-use session and displays a
 * request QR containing only an ephemeral X25519 public key (never a
 * passphrase, credential, or key material). The old device scans it, the user
 * explicitly approves, and only then is the vault DataKey sealed to the new
 * device's key with a libsodium sealed box (X25519 + XSalsa20-Poly1305) and
 * shown as a response QR. The new device scans the response, validates it
 * against its own session and the expected vault id, and only then hands the
 * key to the caller for committing.
 *
 * Both screens should display verificationCode() so the user can confirm the
 * two devices are talking to each other before approving.
 */

type WindnotesPairingModule = {
  createSession(ttlSeconds: number): Promise<{ sessionId: string; publicKey: string; expiresAt: number }>;
  sealToPublicKey(publicKeyBase64: string, plaintextBase64: string): Promise<string>;
  sealOpenWithSession(sealedBase64: string): Promise<string>;
  destroySession(): Promise<void>;
  decodeImageQr(uri: string): Promise<string>;
};
const NativePairing = NativeModules.WindnotesPairing as WindnotesPairingModule | undefined;
export const isPairingAvailable = !!NativePairing;

const REQUEST_TYPE = "windnotes-pair-request-v1";
const RESPONSE_TYPE = "windnotes-pair-response-v1";
const VERSION = 1;
export const PAIRING_TTL_MS = 15 * 60 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_QR_LENGTH = 4096;
const SID_PATTERN = /^[0-9a-f]{32}$/;
const VID_PATTERN = /^[0-9a-f]{64}$/;
const B64_PATTERN = /^[A-Za-z0-9+/_-]+={0,2}$/;

export type PairingRequest = { sessionId: string; publicKey: string; vaultId?: string; createdAt: number };
export type PairingSession = { request: PairingRequest; expiresAt: number; consumed: boolean };
export type PairingResult = { key: DataKey; vaultId: string };

function requireNative() {
  if (!NativePairing) throw new Error("QR pairing is unavailable on this platform.");
  return NativePairing;
}

function pairingRequestPayload(request: PairingRequest) {
  const payload: Record<string, unknown> = {
    v: VERSION,
    t: REQUEST_TYPE,
    sid: request.sessionId,
    pk: request.publicKey,
    iat: request.createdAt
  };
  if (request.vaultId) payload.vid = request.vaultId;
  return JSON.stringify(payload);
}

function pairingResponsePayload(sessionId: string, cipher: string) {
  return JSON.stringify({ v: VERSION, t: RESPONSE_TYPE, sid: sessionId, ct: cipher });
}

/** Short out-of-band code shown on both screens; a mismatch means the wrong QR was scanned. */
export function verificationCode(request: PairingRequest | PairingSession) {
  const target = "sessionId" in request ? request : (request as PairingSession).request;
  const code = bytesToHex(
    sha256(Buffer.from(`${REQUEST_TYPE}:${target.sessionId}:${target.publicKey}`, "utf8"))
  )
    .slice(0, 8)
    .toUpperCase();
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** New device: start a short-lived single-use pairing session. */
export async function createPairingSession(options?: { vaultId?: string; ttlMs?: number }): Promise<PairingSession> {
  const native = requireNative();
  if (options?.vaultId !== undefined && !VID_PATTERN.test(options.vaultId))
    throw new Error("The vault id for pairing is invalid.");
  const ttlMs = options?.ttlMs ?? PAIRING_TTL_MS;
  if (ttlMs <= 0 || ttlMs > 60 * 60 * 1000) throw new Error("The pairing session duration is invalid.");
  const session = await native.createSession(Math.ceil(ttlMs / 1000));
  return {
    request: {
      sessionId: session.sessionId,
      publicKey: session.publicKey,
      vaultId: options?.vaultId,
      createdAt: Date.now()
    },
    expiresAt: session.expiresAt,
    consumed: false
  };
}

/** The QR payload the new device displays. */
export function pairingRequestQr(session: PairingSession) {
  if (session.consumed) throw new Error("This pairing session was already used. Start pairing again.");
  if (Date.now() > session.expiresAt) throw new Error("This pairing request has expired. Start pairing again.");
  return pairingRequestPayload(session.request);
}

/** Old device: strict parse of a scanned request QR payload. */
export function parsePairingRequest(raw: string): PairingRequest {
  if (raw.length > MAX_QR_LENGTH) throw new Error("The scanned code is not a Windnotes pairing request.");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The scanned code is not a Windnotes pairing request.");
  }
  const item = value as Record<string, unknown> | undefined;
  if (!item || item.t !== REQUEST_TYPE || item.v !== VERSION || typeof item.iat !== "number" ||
      typeof item.sid !== "string" || !SID_PATTERN.test(item.sid) ||
      typeof item.pk !== "string" || !B64_PATTERN.test(item.pk) ||
      Buffer.from(item.pk, "base64").length !== 32 ||
      (item.vid !== undefined && (typeof item.vid !== "string" || !VID_PATTERN.test(item.vid))))
    throw new Error("The scanned code is not a valid Windnotes pairing request.");
  const now = Date.now();
  if (item.iat > now + CLOCK_SKEW_MS || item.iat < now - PAIRING_TTL_MS - CLOCK_SKEW_MS)
    throw new Error("This pairing request has expired. Have the other device generate a new QR code.");
  return {
    sessionId: item.sid,
    publicKey: item.pk,
    vaultId: item.vid as string | undefined,
    createdAt: item.iat
  };
}

async function decodeQrPayloads() {
  const native = requireNative();
  const photo = await openCamera({ mediaType: "photo", cropping: false, multiple: false, writeTempFile: true });
  try {
    const results: unknown = JSON.parse(await native.decodeImageQr(photo.path));
    return Array.isArray(results) ? results.filter((item): item is string => typeof item === "string") : [];
  } finally {
    await cleanSingle(photo.path).catch(() => undefined);
  }
}

/** Old device: take a photo and read the pairing request QR from it. */
export async function scanPairingRequest(): Promise<PairingRequest> {
  const payloads = await decodeQrPayloads();
  let lastError: unknown;
  for (const payload of payloads) {
    try {
      return parsePairingRequest(payload);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No pairing QR code found in the scanned image.");
}

/**
 * Old device: encrypt the vault key for the new device. Call ONLY after the
 * user has explicitly approved on the approval screen (after verifying the
 * verification code shown on both devices).
 */
export async function approvePairingRequest(
  raw: string | PairingRequest,
  connection: { key: DataKey; vaultId: string }
): Promise<string> {
  const native = requireNative();
  if (!isDataKey(connection?.key)) throw new Error("The vault key is invalid; it cannot be paired.");
  if (!VID_PATTERN.test(connection.vaultId) || vaultId(connection.key) !== connection.vaultId)
    throw new Error("The vault id does not match this vault key; pairing was cancelled.");
  const request = parsePairingRequest(typeof raw === "string" ? raw : pairingRequestPayload(raw));
  if (request.vaultId !== connection.vaultId)
    throw new Error("This pairing request is for a different vault.");
  const plaintext = JSON.stringify({
    v: VERSION,
    t: RESPONSE_TYPE,
    sid: request.sessionId,
    vid: connection.vaultId,
    key: { key: connection.key.key, salt: connection.key.salt }
  });
  const cipher = await native.sealToPublicKey(request.publicKey, Buffer.from(plaintext, "utf8").toString("base64"));
  return pairingResponsePayload(request.sessionId, cipher);
}

function expectActiveSession(session: PairingSession) {
  if (session.consumed) throw new Error("This pairing session was already used. Start pairing again.");
  if (Date.now() > session.expiresAt) throw new Error("This pairing session has expired. Start pairing again.");
}

/** New device: validate a response QR payload against this session, single-use. */
export async function openPairingResponse(
  session: PairingSession,
  raw: string,
  expectedVaultId?: string
): Promise<PairingResult> {
  const native = requireNative();
  expectActiveSession(session);
  if (raw.length > MAX_QR_LENGTH) throw new Error("The scanned code is not a valid pairing response.");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("The scanned code is not a valid pairing response.");
  }
  const item = value as Record<string, unknown> | undefined;
  if (!item || item.t !== RESPONSE_TYPE || item.v !== VERSION ||
      typeof item.sid !== "string" || !SID_PATTERN.test(item.sid) ||
      typeof item.ct !== "string" || !B64_PATTERN.test(item.ct))
    throw new Error("The scanned code is not a valid pairing response.");
  if (item.sid !== session.request.sessionId)
    throw new Error("This pairing response was not generated for this device. Scan the QR shown on the old device.");
  const plaintext = await native.sealOpenWithSession(item.ct);
  const response = JSON.parse(Buffer.from(plaintext, "base64").toString("utf8")) as
    { t?: unknown; sid?: unknown; vid?: unknown; key?: unknown };
  if (!response || response.t !== RESPONSE_TYPE || response.sid !== session.request.sessionId)
    throw new Error("The pairing response is corrupted.");
  if (!isDataKey(response.key)) throw new Error("The paired vault key is invalid.");
  const derivedVaultId = vaultId(response.key);
  if (typeof response.vid !== "string" || !VID_PATTERN.test(response.vid) || response.vid !== derivedVaultId)
    throw new Error("The pairing response does not match this vault.");
  const expected = expectedVaultId ?? session.request.vaultId;
  if (expected !== undefined && response.vid !== expected)
    throw new Error("The paired vault does not match the vault requested on this device.");
  session.consumed = true;
  await native.destroySession();
  return { key: response.key, vaultId: response.vid };
}

/** New device: take a photo, find a response QR, and validate it against this session. */
export async function scanPairingResponse(session: PairingSession, expectedVaultId?: string): Promise<PairingResult> {
  expectActiveSession(session);
  const payloads = await decodeQrPayloads();
  let lastError: unknown;
  for (const payload of payloads) {
    try {
      return await openPairingResponse(session, payload, expectedVaultId);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("No pairing QR code found in the scanned image.");
}

/** Discard an unconsumed session (cancel pairing; wipes the native secret). */
export async function destroyPairingSession(session: PairingSession) {
  session.consumed = true;
  await NativePairing?.destroySession();
}
