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
		expect(readFileSync(path.join(targetDir, "data/db/sessions.db"), "utf8")).toBe(
			"sqlite",
		);
	});

	it("snapshots real SQLite databases and drops stale WAL/SHM beside them", () => {
		const { DatabaseSync } = createRequire(import.meta.url)(
			["node", ":sqlite"].join(""),
		) as {
			DatabaseSync: new (path: string) => {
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

	it("defaults the source to ~/.cline", () => {
		const dirs = resolveImportDirs({ home: root, targetDir });
		expect(dirs.sourceDir).toBe(path.join(root, ".cline"));
		expect(dirs.targetDir).toBe(targetDir);
	});
});
