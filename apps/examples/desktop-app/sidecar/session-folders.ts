import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * Sidebar folder list shared by every client of this desktop install.
 *
 * Only the folder *assignment* lives in session metadata (`folder`); the list
 * of folders itself used to live in the desktop webview's `localStorage`,
 * which a paired phone/browser cannot see (different origin) - so on mobile
 * every session showed up unfoldered. The list is now persisted here instead:
 *
 *   `<data dir>/settings/session-folders.json` — `{ "folders": [{ id, name }] }`
 *
 * The webview mirrors it into `localStorage` as a cache and migrates the old
 * local list on first run (see `session-folders` in the webview).
 */

export type SessionFolderEntry = {
	/** Stable id stored in each session's metadata. */
	id: string;
	name: string;
};

export function sessionFoldersPath(): string {
	return join(resolveClineDataDir(), "settings", "session-folders.json");
}

function normalizeFolderName(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/** Parses any folder list payload, dropping malformed or duplicated entries. */
export function normalizeSessionFolders(value: unknown): SessionFolderEntry[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const seen = new Set<string>();
	const folders: SessionFolderEntry[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== "object") {
			continue;
		}
		const { id, name } = entry as { id?: unknown; name?: unknown };
		if (typeof id !== "string" || typeof name !== "string") {
			continue;
		}
		const trimmedId = id.trim();
		const trimmedName = normalizeFolderName(name);
		if (!trimmedId || !trimmedName || seen.has(trimmedId)) {
			continue;
		}
		seen.add(trimmedId);
		folders.push({ id: trimmedId, name: trimmedName });
	}
	return folders;
}

export function readSessionFolders(): SessionFolderEntry[] {
	try {
		const parsed = JSON.parse(readFileSync(sessionFoldersPath(), "utf8")) as {
			folders?: unknown;
		};
		return normalizeSessionFolders(parsed.folders);
	} catch {
		return [];
	}
}

export function writeSessionFolders(value: unknown): SessionFolderEntry[] {
	const folders = normalizeSessionFolders(value);
	const filePath = sessionFoldersPath();
	const tempPath = `${filePath}.${process.pid}.tmp`;
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(tempPath, `${JSON.stringify({ folders }, null, 2)}\n`, "utf8");
	renameSync(tempPath, filePath);
	return folders;
}
