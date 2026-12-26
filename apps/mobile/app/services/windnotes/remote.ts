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
import { DOMParser, onErrorStopParsing } from "@xmldom/xmldom";
import { Buffer } from "buffer";
import { URL } from "react-native-url-polyfill";
import Blob from "react-native-blob-util";
import { NativeFileStorage, hasNativeStorage, type StorageCredentials } from "./storage";

export type RemoteEntry = { path: string; etag?: string };
type DavMethod = "GET" | "PUT" | "DELETE" | "PROPFIND" | "HEAD" | "MKCOL";
export type StorageProtocol = "webdav" | "ftp" | "ftps" | "sftp";
export interface RemoteStorage {
  list(path: string): Promise<RemoteEntry[]>;
  read(path: string): Promise<string | undefined>;
  write(path: string, value: string, ifAbsent?: boolean): Promise<boolean>;
  delete(path: string): Promise<void>;
  getEtag(path: string): Promise<string | undefined>;
  ensureDirectory(path: string): Promise<void>;
}

function segments(path: string) {
  const parts = path.split("/").filter(Boolean);
  if (parts.some((part) => !/^[\w.-]+$/.test(part) || part === "." || part === ".."))
    throw new Error("Invalid WebDAV object path.");
  return parts.join("/");
}

export class WebDavStorage implements RemoteStorage {
  readonly root: string;
  private readonly authorization: string;
  constructor(url: string, username: string, password: string) {
    const root = new URL(url.trim());
    if (root.protocol !== "https:" || !root.hostname || root.username || root.password || root.search || root.hash)
      throw new Error("Enter an HTTPS WebDAV directory URL without embedded credentials, query, or fragment.");
    if (/[:\r\n]/.test(username)) throw new Error("Invalid WebDAV username.");
    this.root = root.toString().replace(/\/+$/, "") + "/";
    this.authorization = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
  }
  private async request(path: string, method: DavMethod, body?: string, headers: Record<string, string> = {}) {
    return Blob.config({ followRedirect: false, timeout: 30000 }).fetch(
      method as any, this.root + segments(path) + (path.endsWith("/") && segments(path) ? "/" : ""),
      { Authorization: this.authorization, ...headers }, body
    );
  }
  async list(path: string) {
    const directory = segments(path);
    const response = await this.request(directory ? `${directory}/` : "", "PROPFIND",
      '<propfind xmlns="DAV:"><prop><getetag/></prop></propfind>',
      { Depth: "1", "Content-Type": "application/xml; charset=utf-8" });
    if (response.info().status !== 207) throw new Error(`WebDAV PROPFIND failed (${response.info().status}).`);
    return parseListing(await response.text(), this.root, directory);
  }
  async read(path: string) {
    const response = await this.request(path, "GET");
    const { status } = response.info();
    if (status === 404) return;
    if (status !== 200) throw new Error(`WebDAV GET failed (${status}).`);
    return await response.text();
  }
  async write(path: string, value: string, ifAbsent = false) {
    const response = await this.request(path, "PUT", value, {
      "Content-Type": "application/json; charset=utf-8",
      ...(ifAbsent ? { "If-None-Match": "*" } : {})
    });
    const { status } = response.info();
    if (ifAbsent && status === 412) return false;
    if (![200, 201, 204].includes(status)) throw new Error(`WebDAV PUT failed (${status}).`);
    return true;
  }
  async delete(path: string) {
    const { status } = (await this.request(path, "DELETE")).info();
    if (![200, 204, 404].includes(status)) throw new Error(`WebDAV DELETE failed (${status}).`);
  }
  async getEtag(path: string) {
    const { status, headers } = (await this.request(path, "HEAD")).info();
    if (status === 404) return;
    if (status !== 200) throw new Error(`WebDAV HEAD failed (${status}).`);
    const etag = Object.entries(headers as Record<string, string>).find(([key]) => key.toLowerCase() === "etag")?.[1];
    return typeof etag === "string" ? etag : undefined;
  }
  async ensureDirectory(path: string) {
    const parts = segments(path).split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const { status } = (await this.request(current + "/", "MKCOL")).info();
      if (status !== 201 && status !== 405) throw new Error(`WebDAV MKCOL failed (${status}).`);
    }
  }
}

export function isStorageProtocolAvailable(protocol: StorageProtocol) {
  return protocol === "webdav" || hasNativeStorage;
}
export function createRemoteStorage(protocol: StorageProtocol, settings: StorageCredentials): RemoteStorage {
  if (protocol === "webdav") return new WebDavStorage(settings.url, settings.username, settings.password);
  if (!hasNativeStorage) throw new Error(`${protocol.toUpperCase()} storage is unavailable on this platform.`);
  return new NativeFileStorage(protocol, settings);
}

export function parseListing(xml: string, root: string, directory: string): RemoteEntry[] {
  if (xml.length > 16_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid WebDAV directory listing.");
  const doc = new DOMParser({ onError: onErrorStopParsing }).parseFromString(xml, "application/xml");
  if (doc.documentElement?.localName !== "multistatus" || doc.documentElement.namespaceURI !== "DAV:")
    throw new Error("Invalid WebDAV directory listing.");
  const parent = new URL(directory ? `${directory}/` : "", root);
  return Array.from(doc.getElementsByTagNameNS("DAV:", "response")).flatMap((element) => {
    const href = element.getElementsByTagNameNS("DAV:", "href")[0]?.textContent;
    if (!href) return [];
    const url = new URL(href, parent.toString());
    if (url.origin !== parent.origin || !url.pathname.startsWith(parent.pathname)) return [];
    const name = decodeURIComponent(url.pathname.slice(parent.pathname.length)).replace(/\/$/, "");
    if (!/^[\w.-]+$/.test(name) || name === "." || name === "..") return [];
    return [{ path: directory ? `${directory}/${name}` : name, etag: element.getElementsByTagNameNS("DAV:", "getetag")[0]?.textContent ?? undefined }];
  });
}
