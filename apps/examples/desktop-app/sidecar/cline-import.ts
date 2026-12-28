import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { resolveClineDir } from "@cline/shared/storage";
import type {
	ClineImportMarker,
	ClineImportReport,
	ClineImportStatus,
} from "../webview/lib/cline-import";

/** Marker file (relative to the target Cline dir) recording the last import. */
const IMPORT_MARKER_RELATIVE_PATH = join("data", "decline-import.json");

/**
 * Entries copied from the source install, relative to the Cline dir: provider
 * credentials and model catalogs (`data/settings`), chat history
 * (`data/sessions`, `data/db`), global state and per-workspace data.
 *
 * Deliberately not copied — these belong to the running installation, not to
 * the user's data: `data/locks` (Hub lock, owner record, auth token),
 * `data/logs`, `data/cache`, `data/checkpoint-scratch` (regenerable scratch),
 * and SQLite `*-shm` shared-memory indexes (rebuilt on next open).
 */
const IMPORT_ENTRIES = [
	"data/settings",
	"data/sessions",
	"data/db",
	"data/workspaces",
	"data/teams",
	"data/connectors",
	"data/remote-config-workspace",
	"data/globalState.json",
	"data/secrets.json",
	"apps",
	"cron",
	"plugins",
	"tasks",
] as const;

const SKIPPED_FILE_SUFFIXES = ["-shm", "-wal"] as const;

export interface ClineImportOptions {
	sourceDir?: string;
	targetDir?: string;
	home?: string;
	overwrite?: boolean;
}

interface ImportDirs {
	sourceDir: string;
	targetDir: string;
}

interface CopyCounters {
	copiedFiles: number;
	skippedFiles: number;
}

function normalizeDir(value: string): string {
	return resolve(value.trim());
}

/**
 * Resolves the source (the official Cline install, `~/.cline` by default) and
 * the target (this install's own Cline dir, `~/.decline` when the channel set
 * `CLINE_DIR`).
 */
export function resolveImportDirs(
	options: Pick<ClineImportOptions, "sourceDir" | "targetDir" | "home"> = {},
): ImportDirs {
	const home = options.home ?? homedir();
	return {
		sourceDir: normalizeDir(options.sourceDir ?? join(home, ".cline")),
		targetDir: normalizeDir(options.targetDir ?? resolveClineDir()),
	};
}

/** True when `child` is `parent` itself or lives inside it. */
function isSameOrNested(parent: string, child: string): boolean {
	const rel = relative(parent, child);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** A directory that carries any of the data this import copies. */
function isClineDataDir(dir: string): boolean {
	return (
		existsSync(join(dir, "data", "settings")) ||
		existsSync(join(dir, "data", "sessions")) ||
		existsSync(join(dir, "data", "db"))
	);
}

/**
 * A target this channel has not really used yet: no provider configured and no
 * session recorded. First launch already creates an empty database set and
 * default settings, so "file exists" alone must not count as user data — it
 * would skip exactly the data the import exists to bring over.
 */
function isFreshTarget(dir: string): boolean {
	try {
		const providers = JSON.parse(
			readFileSync(join(dir, "data", "settings", "providers.json"), "utf8"),
		) as { providers?: Record<string, unknown> };
		if (Object.keys(providers.providers ?? {}).length > 0) {
			return false;
		}
	} catch {
		// Missing or unreadable providers file: nothing to protect there.
	}
	try {
		return readdirSync(join(dir, "data", "sessions")).length === 0;
	} catch {
		return true;
	}
}

interface SqliteConnection {
	exec(sql: string): void;
	close?: () => void;
}

function sqlStringLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Opens a database with whichever SQLite driver the runtime has (Bun's
 * `bun:sqlite`, Node's `node:sqlite`). Returns null when the file is not a
 * usable SQLite database or the runtime has no driver, so callers can fall
 * back to a plain file copy.
 */
function openSqliteDatabase(
	path: string,
	options: { readonly?: boolean } = {},
): SqliteConnection | null {
	const require = createRequire(import.meta.url);
	try {
		if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
			const { Database } = require("bun:sqlite") as {
				Database: new (
					path: string,
					options?: { readonly?: boolean },
				) => SqliteConnection;
			};
			return options.readonly
				? new Database(path, { readonly: true })
				: new Database(path);
		}
		const { DatabaseSync } = require(["node", ":sqlite"].join("")) as {
			DatabaseSync: new (
				path: string,
				options?: { readOnly?: boolean },
			) => SqliteConnection;
		};
		return options.readonly
			? new DatabaseSync(path, { readOnly: true })
			: new DatabaseSync(path);
	} catch {
		return null;
	}
}

/**
 * Copies one SQLite database as a self-contained snapshot. A plain file copy
 * of a live database can tear — the database and its WAL are two files written
 * at different moments — while VACUUM INTO reads through a transaction, folds
 * the WAL in, and writes a compact copy. Returns false when the file is not a
 * usable SQLite database (or the runtime has no driver), so callers fall back
 * to a plain file copy.
 */
function snapshotSqliteDatabase(
	sourcePath: string,
	targetPath: string,
): boolean {
	rmSync(targetPath, { force: true });
	const db = openSqliteDatabase(sourcePath, { readonly: true });
	if (!db) {
		return false;
	}
	try {
		db.exec("PRAGMA busy_timeout = 5000");
		db.exec(`VACUUM INTO ${sqlStringLiteral(targetPath)}`);
		return true;
	} catch {
		return false;
	} finally {
		db.close?.();
	}
}

function copyDatabaseFile(sourcePath: string, targetPath: string): void {
	if (snapshotSqliteDatabase(sourcePath, targetPath)) {
		// The snapshot is self-contained; a stale target WAL/SHM from this
		// install's previous (empty) database must not linger beside it.
		rmSync(`${targetPath}-wal`, { force: true });
		rmSync(`${targetPath}-shm`, { force: true });
		return;
	}
	copyFileSync(sourcePath, targetPath);
	// A plain copy needs the WAL beside it or committed pages go missing.
	const wal = `${sourcePath}-wal`;
	if (existsSync(wal)) {
		copyFileSync(wal, `${targetPath}-wal`);
	}
}

/**
 * Session manifests and the sessions database record absolute paths into the
 * install that wrote them (`messages_path`, `compaction_path`, `transcript_path`,
 * `hook_path`). Copied verbatim they still point at the source install, so this
 * app would read — and append to — the original Cline's message files: two apps
 * writing one conversation, each one dropping the other's turns. Rebasing them
 * onto the target dir is what makes the imported history this install's own.
 */
function rebaseSourcePath(
	value: string,
	sourceDir: string,
	targetDir: string,
): string {
	if (value === sourceDir) {
		return targetDir;
	}
	for (const separator of ["/", "\\"]) {
		const sourcePrefix = sourceDir.endsWith(separator)
			? sourceDir
			: `${sourceDir}${separator}`;
		if (value.startsWith(sourcePrefix)) {
			return `${targetDir}${value.slice(sourceDir.length)}`;
		}
	}
	return value;
}

function rebaseJsonPaths(
	value: unknown,
	sourceDir: string,
	targetDir: string,
): unknown {
	if (typeof value === "string") {
		return rebaseSourcePath(value, sourceDir, targetDir);
	}
	if (Array.isArray(value)) {
		return value.map((item) => rebaseJsonPaths(item, sourceDir, targetDir));
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).map(([key, item]) => [
				key,
				rebaseJsonPaths(item, sourceDir, targetDir),
			]),
		);
	}
	return value;
}

const SESSION_PATH_COLUMNS = [
	"messages_path",
	"transcript_path",
	"hook_path",
	// A no-project chat session's cwd/workspace lives inside the source
	// install (`~/.cline/data/workspaces/chat`). Left pointing there, the
	// session keeps working in the original Cline's workspace — untrusted in
	// this install and not its own — so it is rebased like the message paths.
	"cwd",
	"workspace_root",
] as const;

/** Rewrites session manifests that point into the source install. */
function rebaseSessionManifests(sourceDir: string, targetDir: string): number {
	const sessionsDir = join(targetDir, "data", "sessions");
	let entries: string[];
	try {
		entries = readdirSync(sessionsDir);
	} catch {
		return 0;
	}
	let rewritten = 0;
	for (const sessionId of entries) {
		const manifestPath = join(sessionsDir, sessionId, `${sessionId}.json`);
		if (!existsSync(manifestPath)) {
			continue;
		}
		try {
			const raw = readFileSync(manifestPath, "utf8");
			if (!raw.includes(sourceDir)) {
				continue;
			}
			const rebased = rebaseJsonPaths(JSON.parse(raw), sourceDir, targetDir);
			writeFileSync(
				manifestPath,
				`${JSON.stringify(rebased, null, 2)}\n`,
				"utf8",
			);
			rewritten += 1;
		} catch {
			// An unreadable manifest is left alone rather than failing the copy.
		}
	}
	return rewritten;
}

/**
 * Rewrites the path columns of the copied sessions database (message, hook and
 * transcript paths, plus a chat session's `cwd`/`workspace_root`). The prefix
 * match uses `substr`, not `LIKE`: the source path may contain `_` or `%`,
 * which `LIKE` would treat as wildcards.
 */
function rebaseSessionDatabase(sourceDir: string, targetDir: string): boolean {
	const databasePath = join(targetDir, "data", "db", "sessions.db");
	if (!existsSync(databasePath)) {
		return false;
	}
	// Only touch a real SQLite file: opening a placeholder (or any other file)
	// makes SQLite side-create/drop a `-wal`, disturbing what was just copied.
	try {
		const header = readFileSync(databasePath)
			.subarray(0, 16)
			.toString("latin1");
		if (header !== "SQLite format 3\u0000") {
			return false;
		}
	} catch {
		return false;
	}
	const db = openSqliteDatabase(databasePath);
	if (!db) {
		return false;
	}
	try {
		db.exec("PRAGMA busy_timeout = 5000");
		for (const separator of ["/", "\\"]) {
			const sourcePrefix = sourceDir.endsWith(separator)
				? sourceDir
				: `${sourceDir}${separator}`;
			const prefix = sqlStringLiteral(sourcePrefix);
			const target = sqlStringLiteral(targetDir);
			for (const column of SESSION_PATH_COLUMNS) {
				try {
					db.exec(
						`UPDATE sessions SET ${column} = ${target} || substr(${column}, length(${prefix})) WHERE substr(${column}, 1, length(${prefix})) = ${prefix}`,
					);
				} catch {
					// Column missing in older databases: nothing to rebase there.
				}
			}
		}
		return true;
	} catch {
		return false;
	} finally {
		db.close?.();
	}
}

/**
 * Makes an already copied install self-contained: manifests and the sessions
 * database stop pointing at the original Cline directory. Safe to re-run.
 */
export function rebaseImportedSessionPaths(
	options: Pick<ClineImportOptions, "sourceDir" | "targetDir" | "home"> = {},
): { manifests: number; database: boolean } {
	const { sourceDir, targetDir } = resolveImportDirs(options);
	return {
		manifests: rebaseSessionManifests(sourceDir, targetDir),
		database: rebaseSessionDatabase(sourceDir, targetDir),
	};
}

function readMarker(targetDir: string): ClineImportMarker | null {
	try {
		const raw = readFileSync(
			join(targetDir, IMPORT_MARKER_RELATIVE_PATH),
			"utf8",
		);
		const parsed = JSON.parse(raw) as Partial<ClineImportMarker>;
		if (
			typeof parsed.sourceDir !== "string" ||
			typeof parsed.importedAt !== "string"
		) {
			return null;
		}
		return {
			sourceDir: parsed.sourceDir,
			targetDir:
				typeof parsed.targetDir === "string" ? parsed.targetDir : targetDir,
			importedAt: parsed.importedAt,
			copiedFiles:
				typeof parsed.copiedFiles === "number" ? parsed.copiedFiles : 0,
			skippedFiles:
				typeof parsed.skippedFiles === "number" ? parsed.skippedFiles : 0,
		};
	} catch {
		return null;
	}
}

export function readClineImportStatus(
	options: Pick<ClineImportOptions, "sourceDir" | "targetDir" | "home"> = {},
): ClineImportStatus {
	const { sourceDir, targetDir } = resolveImportDirs(options);
	return {
		sourceDir,
		targetDir,
		sourceAvailable: sourceDir !== targetDir && isClineDataDir(sourceDir),
		targetHasData: isClineDataDir(targetDir),
		lastImport: readMarker(targetDir),
	};
}

/**
 * Copies one source entry into the target. Returns whether any file ended up
 * copied, so callers can report which top-level entries contributed.
 */
function copyEntry(
	sourcePath: string,
	targetPath: string,
	overwrite: boolean,
	counters: CopyCounters,
): boolean {
	const stats = statSync(sourcePath);
	if (stats.isDirectory()) {
		let copied = false;
		for (const name of readdirSync(sourcePath)) {
			if (SKIPPED_FILE_SUFFIXES.some((suffix) => name.endsWith(suffix))) {
				counters.skippedFiles += 1;
				continue;
			}
			copied =
				copyEntry(
					join(sourcePath, name),
					join(targetPath, name),
					overwrite,
					counters,
				) || copied;
		}
		return copied;
	}
	// Sockets, FIFOs and symlinks are runtime artefacts, not user data.
	if (!stats.isFile()) {
		return false;
	}
	if (existsSync(targetPath) && !overwrite) {
		counters.skippedFiles += 1;
		return false;
	}
	mkdirSync(dirname(targetPath), { recursive: true });
	if (sourcePath.endsWith(".db")) {
		copyDatabaseFile(sourcePath, targetPath);
	} else {
		copyFileSync(sourcePath, targetPath);
	}
	counters.copiedFiles += 1;
	return true;
}

/**
 * Copies settings, provider catalogs and chat history from another Cline
 * install into this one. Existing files in the target are kept unless
 * `overwrite` is set, so a re-import never discards newer local edits by
 * default — except on a fresh target (no providers, no sessions): the app
 * creates empty databases and default settings on first launch, and those
 * placeholders must not block the data this import exists to bring over.
 * The original directory is only ever read.
 */
export function importClineData(
	options: ClineImportOptions = {},
): ClineImportReport {
	const { sourceDir, targetDir } = resolveImportDirs(options);
	const overwrite = options.overwrite === true || isFreshTarget(targetDir);
	if (sourceDir === targetDir) {
		throw new Error(
			"The source and target directories are the same — nothing to import.",
		);
	}
	if (
		isSameOrNested(sourceDir, targetDir) ||
		isSameOrNested(targetDir, sourceDir)
	) {
		throw new Error(
			"The source and target directories must not contain one another.",
		);
	}
	if (!isClineDataDir(sourceDir)) {
		throw new Error(`No Cline data found at ${sourceDir}.`);
	}

	const counters: CopyCounters = { copiedFiles: 0, skippedFiles: 0 };
	const copiedEntries: string[] = [];
	const missingEntries: string[] = [];
	for (const entry of IMPORT_ENTRIES) {
		const entrySource = join(sourceDir, entry);
		if (!existsSync(entrySource)) {
			missingEntries.push(entry);
			continue;
		}
		if (copyEntry(entrySource, join(targetDir, entry), overwrite, counters)) {
			copiedEntries.push(entry);
		}
	}

	// Manifests and the sessions database carry absolute paths into the source
	// install; without rebasing, this app would keep reading and appending to
	// the original Cline's message files.
	rebaseSessionManifests(sourceDir, targetDir);
	rebaseSessionDatabase(sourceDir, targetDir);

	const marker: ClineImportMarker = {
		sourceDir,
		targetDir,
		importedAt: new Date().toISOString(),
		copiedFiles: counters.copiedFiles,
		skippedFiles: counters.skippedFiles,
	};
	const markerPath = join(targetDir, IMPORT_MARKER_RELATIVE_PATH);
	mkdirSync(dirname(markerPath), { recursive: true });
	writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, "utf8");

	return { ...marker, copiedEntries, missingEntries };
}
