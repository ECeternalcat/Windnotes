/*
This file is part of the Notesnook project (https://notesnook.com/)

Copyright (C) 2023 Streetwriters (Private) Limited

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.
*/

import { getVersion } from "react-native-device-info";

export const WINDNOTES_REPOSITORY = "ECeternalcat/Windnotes";
export const WINDNOTES_GITHUB = `https://github.com/${WINDNOTES_REPOSITORY}`;
export const WINDNOTES_RELEASES = `${WINDNOTES_GITHUB}/releases`;
export const WINDNOTES_RELEASE_API = `https://api.github.com/repos/${WINDNOTES_REPOSITORY}/releases`;

export interface GithubAsset {
  name: string;
  browser_download_url: string;
  content_type?: string;
  size?: number;
}

export interface GithubRelease {
  html_url: string;
  tag_name: string;
  name: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string;
  body: string;
  assets: GithubAsset[];
}

export type GithubVersionInfo = {
  version: string | null;
  releasedAt: string;
  notes: string;
  body: string;
  url: string;
  downloadUrl?: string;
  lastChecked: string;
  needsUpdate: boolean;
  current: string;
};

function parseAndroidTag(tag: string): string | undefined {
  const match = tag.trim().match(/^v?(\d+\.\d+\.\d+)-android$/i);
  return match?.[1];
}

function compareVersions(left: string, right: string) {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
  }
  return 0;
}

export function selectLatestAndroidRelease(
  releases: GithubRelease[],
  current = getVersion()
): GithubVersionInfo | null {
  const candidates = releases
    .filter((release) => !release.draft && !release.prerelease)
    .map((release) => ({ release, version: parseAndroidTag(release.tag_name) }))
    .filter((item): item is { release: GithubRelease; version: string } => !!item.version)
    .sort((a, b) => compareVersions(b.version, a.version));

  const latest = candidates[0];
  if (!latest) return null;
  const arm64 = latest.release.assets?.find((asset) =>
    /(?:arm64-v8a|arm64).*\.apk$/i.test(asset.name)
  );
  return {
    version: latest.version,
    releasedAt: new Date(latest.release.published_at).toISOString(),
    notes: "",
    body: latest.release.body || "",
    url: latest.release.html_url,
    downloadUrl: arm64?.browser_download_url,
    lastChecked: new Date().toISOString(),
    needsUpdate: compareVersions(latest.version, current) > 0,
    current
  };
}

export const getGithubVersion = async (): Promise<GithubVersionInfo | null> => {
  try {
    const response = await fetch(WINDNOTES_RELEASE_API, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Windnotes-Mobile"
      }
    });
    if (!response.ok) return null;
    return selectLatestAndroidRelease((await response.json()) as GithubRelease[]);
  } catch (error) {
    console.warn("Could not check Windnotes GitHub releases", error);
    return null;
  }
};
