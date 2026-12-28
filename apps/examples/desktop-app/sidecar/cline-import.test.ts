import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	importClineData,
	readClineImportStatus,
	rebaseImportedSessionPaths,
	resolveImportDirs,
} from "./cline-import";

function writeSourceFile(
	root: string,
	relativePath: string,
	content: string,
): void {
	const fullPath = path.join(root, relativePath);
	mkdirSync(path.dirname(fullPath), { recursive: true });
	writeFileSync(fullPath, content, "utf8");
}

describe("cline-import – copying the original Cline install", () => {
	let root: string;
	let sourceDir: string;
	let targetDir: string;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "cline-import-test-"));
		sourceDir = path.join(root, ".cline");
		targetDir = path.join(root, ".decline");
		writeSourceFile(
			sourceDir,
			"data/settings/providers.json",
			JSON.stringify({ providers: { plusvibeapi: {} } }),
		);
		writeSourceFile(sourceDir, "data/settings/models.json", '{"version":1}');
		writeSourceFile(sourceDir, "data/globalState.json", "{}");
		writeSourceFile(
			sourceDir,
			"data/sessions/session-1/conversation.json",
			"[]",
		);
		writeSourceFile(sourceDir, "data/db/sessions.db", "sqlite");
		writeSourceFile(sourceDir, "data/db/sessions.db-wal", "wal");
		writeSourceFile(sourceDir, "data/db/sessions.db-shm", "shm");
		writeSourceFile(sourceDir, "data/locks/hub/production.json", '{"pid":1}');
		writeSourceFile(sourceDir, "data/logs/desktop.log", "log");
		writeSourceFile(sourceDir, "plugins/my-plugin/index.js", "export {};");
	});

	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it("copies settings, history and plugins but no runtime state", () => {
		const report = importClineData({ sourceDir, targetDir });

		expect(
			readFileSync(
				path.join(targetDir, "data/settings/providers.json"),
				"utf8",
			),
		).toContain("plusvibeapi");
		expect(
			existsSync(
				path.join(targetDir, "data/sessions/session-1/conversation.json"),
			),
		).toBe(true);
		expect(existsSync(path.join(targetDir, "data/db/sessions.db"))).toBe(true);
		// The WAL carries committed pages, so it travels with its database…
		expect(existsSync(path.join(targetDir, "data/db/sessions.db-wal"))).toBe(
			true,
		);
		// …while the shared-memory index is rebuilt on open and is skipped.
		expect(existsSync(path.join(targetDir, "data/db/sessions.db-shm"))).toBe(
			false,
		);
		// Lock records, logs and caches belong to the running install.
		expect(existsSync(path.join(targetDir, "data/locks"))).toBe(false);
		expect(existsSync(path.join(targetDir, "data/logs"))).toBe(false);
		expect(existsSync(path.join(targetDir, "plugins/my-plugin/index.js"))).toBe(
			true,
		);

		expect(report.copiedEntries).toEqual(
			expect.arrayContaining([
				"data/settings",
				"data/sessions",
				"data/db",
				"plugins",
			]),
		);
		expect(report.missingEntries).toContain("cron");
		// Both SQLite companion files are walked but never copied as-is.
		expect(report.skippedFiles).toBe(2);
	});

	it("keeps existing target files once this install has its own data", () => {
		// Not fresh: this channel already configured a provider and ran a chat.
		writeSourceFile(
			targetDir,
			"data/settings/providers.json",
			JSON.stringify({ providers: { mine: {} } }),
		);
		writeSourceFile(targetDir, "data/sessions/local-session/chat.json", "[]");

		const first = importClineData({ sourceDir, targetDir });
		expect(first.skippedFiles).toBeGreaterThan(0);
		expect(
			readFileSync(
				path.join(targetDir, "data/settings/providers.json"),
				"utf8",
			),
		).toContain("mine");
		expect(existsSync(path.join(targetDir, "data/sessions/session-1"))).toBe(
			true,
		);

		const second = importClineData({ sourceDir, targetDir, overwrite: true });
		expect(second.copiedFiles).toBeGreaterThan(0);
		expect(
			readFileSync(
				path.join(targetDir, "data/settings/providers.json"),
				"utf8",
			),
		).toContain("plusvibeapi");
	});

	it("replaces the placeholders a fresh install creates on first launch", () => {
		// First launch creates an empty settings file and empty databases before
		// anyone can press Import; those must not shadow the source data.
		writeSourceFile(
			targetDir,
			"data/settings/providers.json",
			JSON.stringify({ providers: {} }),
		);
		writeSourceFile(targetDir, "data/db/sessions.db", "placeholder");

		const report = importClineData({ sourceDir, targetDir });

		expect(report.copiedFiles).toBeGreaterThan(0);
		expect(
			readFileSync(
				path.join(targetDir, "data/settings/providers.json"),
				"utf8",
			),
		).toContain("plusvibeapi");
		expect(
			readFileSync(path.join(targetDir, "data/db/sessions.db"), "utf8"),
		).toBe("sqlite");
	});

	it("snapshots real SQLite databases and drops stale WAL/SHM beside them", () => {
		const { DatabaseSync } = createRequire(import.meta.url)(
			["node", ":sqlite"].join(""),
		) as {
			DatabaseSync: new (
				path: string,
			) => {
				exec(sql: string): void;
				prepare(sql: string): { get(): unknown };
				close(): void;
			};
		};
		// Replace the text stub seeded above with a real SQLite database.
		rmSync(path.join(sourceDir, "data/db/sessions.db"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-wal"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-shm"), { force: true });
		mkdirSync(path.join(sourceDir, "data/db"), { recursive: true });
		const sourceDb = new DatabaseSync(
			path.join(sourceDir, "data/db/sessions.db"),
		);
		sourceDb.exec(
			"CREATE TABLE sessions (session_id TEXT PRIMARY KEY); INSERT INTO sessions VALUES ('s1'), ('s2');",
		);
		sourceDb.close();

		// Fresh install placeholders: an empty database plus its WAL/SHM.
		writeSourceFile(targetDir, "data/db/sessions.db", "placeholder");
		writeSourceFile(targetDir, "data/db/sessions.db-wal", "stale-wal");
		writeSourceFile(targetDir, "data/db/sessions.db-shm", "stale-shm");

		importClineData({ sourceDir, targetDir });

		const restoredDb = new DatabaseSync(
			path.join(targetDir, "data/db/sessions.db"),
		);
		const { n } = restoredDb
			.prepare("SELECT COUNT(*) AS n FROM sessions")
			.get() as { n: number };
		restoredDb.close();
		expect(n).toBe(2);
		expect(existsSync(path.join(targetDir, "data/db/sessions.db-wal"))).toBe(
			false,
		);
		expect(existsSync(path.join(targetDir, "data/db/sessions.db-shm"))).toBe(
			false,
		);
	});

	it("records the import in a marker surfaced by the status command", () => {
		importClineData({ sourceDir, targetDir });

		const status = readClineImportStatus({ sourceDir, targetDir });
		expect(status.sourceAvailable).toBe(true);
		expect(status.targetHasData).toBe(true);
		expect(status.lastImport?.sourceDir).toBe(sourceDir);

		const marker = JSON.parse(
			readFileSync(path.join(targetDir, "data/decline-import.json"), "utf8"),
		) as { copiedFiles: number };
		expect(marker.copiedFiles).toBeGreaterThan(0);
	});

	it("refuses same, nested or missing source directories", () => {
		expect(() => importClineData({ sourceDir, targetDir: sourceDir })).toThrow(
			/same/i,
		);
		expect(() =>
			importClineData({ sourceDir, targetDir: path.join(sourceDir, "inner") }),
		).toThrow(/contain/i);
		expect(() =>
			importClineData({ sourceDir: path.join(root, "nope"), targetDir }),
		).toThrow(/No Cline data/);
	});

	it("rebases session manifest paths so the copy stops writing the source install", () => {
		writeSourceFile(
			sourceDir,
			"data/sessions/s1/s1.json",
			JSON.stringify(
				{
					session_id: "s1",
					cwd: "/work/project",
					workspace_root: "/work/project",
					messages_path: path.join(
						sourceDir,
						"data/sessions/s1/s1.messages.json",
					),
					compaction_path: path.join(
						sourceDir,
						"data/sessions/s1/s1.compaction.json",
					),
					metadata: {
						notes: "kept as is",
						nested: { messagesPath: path.join(sourceDir, "other.json") },
					},
				},
				null,
				2,
			),
		);

		importClineData({ sourceDir, targetDir });

		const manifest = JSON.parse(
			readFileSync(path.join(targetDir, "data/sessions/s1/s1.json"), "utf8"),
		) as {
			cwd: string;
			workspace_root: string;
			messages_path: string;
			compaction_path: string;
			metadata: { notes: string; nested: { messagesPath: string } };
		};
		expect(manifest.messages_path).toBe(
			path.join(targetDir, "data/sessions/s1/s1.messages.json"),
		);
		expect(manifest.compaction_path).toBe(
			path.join(targetDir, "data/sessions/s1/s1.compaction.json"),
		);
		expect(manifest.metadata.nested.messagesPath).toBe(
			path.join(targetDir, "other.json"),
		);
		// Project paths are not install paths and must survive untouched.
		expect(manifest.cwd).toBe("/work/project");
		expect(manifest.workspace_root).toBe("/work/project");
		expect(manifest.metadata.notes).toBe("kept as is");
	});

	it("rebases the sessions database paths onto the imported copy", () => {
		const { DatabaseSync } = createRequire(import.meta.url)(
			["node", ":sqlite"].join(""),
		) as {
			DatabaseSync: new (
				path: string,
			) => {
				exec(sql: string): void;
				prepare(sql: string): { all(): unknown[] };
				close(): void;
			};
		};
		rmSync(path.join(sourceDir, "data/db/sessions.db"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-wal"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-shm"), { force: true });
		const sourceDb = new DatabaseSync(
			path.join(sourceDir, "data/db/sessions.db"),
		);
		sourceDb.exec(
			"CREATE TABLE sessions (session_id TEXT PRIMARY KEY, messages_path TEXT, transcript_path TEXT, hook_path TEXT);",
		);
		sourceDb.exec(
			`INSERT INTO sessions VALUES ('s1', '${path.join(sourceDir, "data/sessions/s1/s1.messages.json")}', '${path.join(sourceDir, "data/sessions/s1/s1.transcript.jsonl")}', '${path.join(sourceDir, "hooks/s1.json")}');`,
		);
		sourceDb.exec(
			"INSERT INTO sessions VALUES ('s2', '/elsewhere/s2.messages.json', '', '');",
		);
		sourceDb.close();

		importClineData({ sourceDir, targetDir });

		const restoredDb = new DatabaseSync(
			path.join(targetDir, "data/db/sessions.db"),
		);
		const rows = restoredDb
			.prepare(
				"SELECT session_id, messages_path, transcript_path, hook_path FROM sessions ORDER BY session_id",
			)
			.all() as Array<Record<string, string>>;
		restoredDb.close();
		expect(rows).toEqual([
			{
				session_id: "s1",
				messages_path: path.join(
					targetDir,
					"data/sessions/s1/s1.messages.json",
				),
				transcript_path: path.join(
					targetDir,
					"data/sessions/s1/s1.transcript.jsonl",
				),
				hook_path: path.join(targetDir, "hooks/s1.json"),
			},
			{
				session_id: "s2",
				messages_path: "/elsewhere/s2.messages.json",
				transcript_path: "",
				hook_path: "",
			},
		]);
	});

	it("rebases a chat session's workspace columns onto the imported copy", () => {
		const { DatabaseSync } = createRequire(import.meta.url)(
			["node", ":sqlite"].join(""),
		) as {
			DatabaseSync: new (path: string) => {
				exec(sql: string): void;
				prepare(sql: string): { all(): unknown[] };
				close(): void;
			};
		};
		rmSync(path.join(sourceDir, "data/db/sessions.db"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-wal"), { force: true });
		rmSync(path.join(sourceDir, "data/db/sessions.db-shm"), { force: true });
		const chatWorkspace = path.join(sourceDir, "data/workspaces/chat");
		const sourceDb = new DatabaseSync(
			path.join(sourceDir, "data/db/sessions.db"),
		);
		sourceDb.exec(
			"CREATE TABLE sessions (session_id TEXT PRIMARY KEY, cwd TEXT, workspace_root TEXT);",
		);
		sourceDb.exec(
			`INSERT INTO sessions VALUES ('s1', '${chatWorkspace}', '${chatWorkspace}');`,
		);
		// A project folder outside the install is not an install path.
		sourceDb.exec(
			"INSERT INTO sessions VALUES ('s2', '/work/project', '/work/project');",
		);
		sourceDb.close();

		importClineData({ sourceDir, targetDir });

		const restoredDb = new DatabaseSync(
			path.join(targetDir, "data/db/sessions.db"),
		);
		const rows = restoredDb
			.prepare(
				"SELECT session_id, cwd, workspace_root FROM sessions ORDER BY session_id",
			)
			.all() as Array<Record<string, string>>;
		restoredDb.close();
		expect(rows).toEqual([
			{
				session_id: "s1",
				cwd: path.join(targetDir, "data/workspaces/chat"),
				workspace_root: path.join(targetDir, "data/workspaces/chat"),
			},
			{
				session_id: "s2",
				cwd: "/work/project",
				workspace_root: "/work/project",
			},
		]);
	});

	it("repairs workspace columns of an already imported sessions database", () => {
		const { DatabaseSync } = createRequire(import.meta.url)(
			["node", ":sqlite"].join(""),
		) as {
			DatabaseSync: new (path: string) => {
				exec(sql: string): void;
				prepare(sql: string): { all(): unknown[] };
				close(): void;
			};
		};
		rmSync(path.join(targetDir, "data/db/sessions.db"), { force: true });
		mkdirSync(path.join(targetDir, "data/db"), { recursive: true });
		const chatWorkspace = path.join(sourceDir, "data/workspaces/chat");
		const targetDb = new DatabaseSync(
			path.join(targetDir, "data/db/sessions.db"),
		);
		targetDb.exec(
			"CREATE TABLE sessions (session_id TEXT PRIMARY KEY, cwd TEXT, workspace_root TEXT);",
		);
		targetDb.exec(
			`INSERT INTO sessions VALUES ('s1', '${chatWorkspace}', '${chatWorkspace}');`,
		);
		targetDb.close();

		const result = rebaseImportedSessionPaths({ sourceDir, targetDir });

		expect(result.database).toBe(true);
		const restoredDb = new DatabaseSync(
			path.join(targetDir, "data/db/sessions.db"),
		);
		const rows = restoredDb
			.prepare("SELECT cwd, workspace_root FROM sessions WHERE session_id = 's1'")
			.all() as Array<Record<string, string>>;
		restoredDb.close();
		expect(rows).toEqual([
			{
				cwd: path.join(targetDir, "data/workspaces/chat"),
				workspace_root: path.join(targetDir, "data/workspaces/chat"),
			},
		]);
	});

	it("repairs an already imported copy that still points at the source install", () => {
		// An import performed before the rebase existed: the copied manifest
		// still names the source install's message file.
		writeSourceFile(
			targetDir,
			"data/sessions/s1/s1.json",
			JSON.stringify({
				session_id: "s1",
				messages_path: path.join(
					sourceDir,
					"data/sessions/s1/s1.messages.json",
				),
			}),
		);

		const result = rebaseImportedSessionPaths({ sourceDir, targetDir });

		expect(result.manifests).toBe(1);
		const manifest = JSON.parse(
			readFileSync(path.join(targetDir, "data/sessions/s1/s1.json"), "utf8"),
		) as { messages_path: string };
		expect(manifest.messages_path).toBe(
			path.join(targetDir, "data/sessions/s1/s1.messages.json"),
		);
		// Second run has nothing left to rewrite.
		expect(rebaseImportedSessionPaths({ sourceDir, targetDir }).manifests).toBe(
			0,
		);
	});

	it("defaults the source to ~/.cline", () => {
		const dirs = resolveImportDirs({ home: root, targetDir });
		expect(dirs.sourceDir).toBe(path.join(root, ".cline"));
		expect(dirs.targetDir).toBe(targetDir);
	});
});
