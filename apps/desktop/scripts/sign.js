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

const { execSync } = require("child_process");

/**
 * Code signing hook for electron-builder.
 *
 * Upstream Notesnook releases are signed with Streetwriters' own Azure Trusted
 * Signing account. That identity does not belong to Windnotes and must never
 * be used for Windnotes builds, which are therefore unsigned by default.
 *
 * To sign a Windnotes build, set `WINDNOTES_SIGN_COMMAND` to a command that
 * signs the file given as its last argument, for example:
 *   WINDNOTES_SIGN_COMMAND='signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /n "Windnotes" /a'
 * The command is executed from the app directory with the absolute path of the
 * file appended, and a non-zero exit fails the packaging.
 */
module.exports = async function (configuration) {
  if (process.env.NOTESNOOK_STAGING) return;
  const command = process.env.WINDNOTES_SIGN_COMMAND;
  if (!command || !command.trim()) return;

  console.debug("Signing", configuration.path, "with WINDNOTES_SIGN_COMMAND");
  execSync(`${command} "${configuration.path}"`, {
    env: process.env,
    stdio: "inherit"
  });
  console.debug("Signed", configuration.path);
};
