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

/**
 * Windnotes local-edition policy. This only removes client-side commercial
 * limits for features that already execute locally. It does not grant a
 * Notesnook subscription and must never be used for cloud authorization,
 * server quotas, billing, or account entitlements.
 */
export function isWindnotesLocalEdition() {
  return (globalThis as { __WINDNOTES_LOCAL_EDITION__?: boolean })
    .__WINDNOTES_LOCAL_EDITION__ === true;
}

export const WINDNOTES_LOCAL_FEATURES = new Set([
  "blockLinking",
  "taskList",
  "outlineList",
  "callout",
  "colors",
  "tags",
  "notebooks",
  "activeReminders",
  "appLock",
  "fullQualityImages",
  "shortcuts",
  "defaultNotebookAndTag",
  "recurringReminders",
  "pinNoteInNotification",
  "createNoteFromNotificationDrawer",
  "defaultSidebarTab",
  "customHomepage",
  "markdownShortcuts",
  "fontLigatures",
  "customToolbarPreset",
  "customizableSidebar",
  "disableTrashCleanup",
  "maxNoteVersions",
  "fullOfflineMode",
  "androidLauncherShortcuts",
  "expiringNotes",
  "exportTableAsCsv",
  "importCsvToTable"
]);

export function isWindnotesLocalFeature(id: string) {
  return isWindnotesLocalEdition() && WINDNOTES_LOCAL_FEATURES.has(id);
}
