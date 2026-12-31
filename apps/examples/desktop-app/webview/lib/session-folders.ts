import type { SessionThread } from "@/hooks/use-session-history";

/**
 * Sidebar folders: user-named buckets sessions can be dragged into.
 *
 * The folder list (ids + names) is shared by every client of this desktop
 * install: the sidecar persists it in `<data dir>/settings/session-folders.json`
 * (`get_session_folders` / `set_session_folders`), because the phone/browser
 * client has its own origin and therefore its own `localStorage`. The local
 * profile (`SESSION_FOLDERS_STORAGE_KEY`) is kept as a cache and as the source
 * for the one-time migration of a list created before the list was shared.
 * Only the assignment is persisted per session — in session metadata under
 * `folder` (see FOLDER_METADATA_KEY), so moving a session writes through the
 * same Hub command a pin does.
 */
export const SESSION_FOLDERS_STORAGE_KEY = "cline.code.session-folders.v1";

export type SessionFolder = {
	/** Stable id stored in each session's metadata. */
	id: string;
	name: string;
};

function normalizeFolderName(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

/** Parses any folder list payload, dropping malformed or duplicated entries. */
export function normalizeSessionFolders(value: unknown): SessionFolder[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const seen = new Set<string>();
	const folders: SessionFolder[] = [];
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

/** Parses the stored folder list, dropping anything malformed or duplicated. */
export function parseSessionFolders(
	raw: string | null | undefined,
): SessionFolder[] {
	if (!raw) {
		return [];
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	return normalizeSessionFolders(parsed);
}

export function readSessionFoldersFromWindow(): SessionFolder[] {
	if (typeof window === "undefined") {
		return [];
	}
	try {
		return parseSessionFolders(
			window.localStorage.getItem(SESSION_FOLDERS_STORAGE_KEY),
		);
	} catch {
		return [];
	}
}

export function writeSessionFoldersToWindow(
	folders: readonly SessionFolder[],
): void {
	if (typeof window === "undefined") {
		return;
	}
	try {
		window.localStorage.setItem(
			SESSION_FOLDERS_STORAGE_KEY,
			JSON.stringify(folders),
		);
	} catch {
		// Storage is best-effort: a full quota must not break the sidebar.
	}
}

export function createFolderId(
	existing: readonly SessionFolder[],
	now: number = Date.now(),
): string {
	const taken = new Set(existing.map((folder) => folder.id));
	const base = `folder_${now.toString(36)}`;
	let id = base;
	for (let suffix = 2; taken.has(id); suffix += 1) {
		id = `${base}_${suffix}`;
	}
	return id;
}

/** `New folder`, `New folder 2`, … for a freshly created folder. */
export function nextFolderName(
	existing: readonly SessionFolder[],
	base = "New folder",
): string {
	const taken = new Set(existing.map((folder) => folder.name.toLowerCase()));
	if (!taken.has(base.toLowerCase())) {
		return base;
	}
	for (let suffix = 2; ; suffix += 1) {
		const candidate = `${base} ${suffix}`;
		if (!taken.has(candidate.toLowerCase())) {
			return candidate;
		}
	}
}

/** A folder with the threads it holds, newest first as the list gave them. */
export type FolderThreadGroup = {
	folder: SessionFolder;
	threads: SessionThread[];
};

export type FolderedThreads = {
	/** Every folder, in folder order — empty ones included so it can be filled. */
	groups: FolderThreadGroup[];
	/** Threads in no folder (or in a folder that no longer exists). */
	unfoldered: SessionThread[];
};

/**
 * Splits the thread list into folder groups and the remaining threads. A
 * thread whose `folder` points at a folder that was deleted counts as
 * unfoldered rather than disappearing from the sidebar.
 */
export function partitionThreadsByFolder(
	threads: readonly SessionThread[],
	folders: readonly SessionFolder[],
): FolderedThreads {
	const byFolder = new Map<string, SessionThread[]>();
	for (const folder of folders) {
		byFolder.set(folder.id, []);
	}
	const unfoldered: SessionThread[] = [];
	for (const thread of threads) {
		const bucket = thread.folder ? byFolder.get(thread.folder) : undefined;
		if (bucket) {
			bucket.push(thread);
		} else {
			unfoldered.push(thread);
		}
	}
	return {
		groups: folders.map((folder) => ({
			folder,
			threads: byFolder.get(folder.id) ?? [],
		})),
		unfoldered,
	};
}
