// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionThread } from "@/hooks/use-session-history";
import {
	createFolderId,
	nextFolderName,
	normalizeSessionFolders,
	parseSessionFolders,
	partitionThreadsByFolder,
	readSessionFoldersFromWindow,
	SESSION_FOLDERS_STORAGE_KEY,
	writeSessionFoldersToWindow,
} from "./session-folders";

function thread(id: string, folder?: string): SessionThread {
	return {
		id,
		title: id,
		codebase: "repo",
		workspacePath: "/work/repo",
		time: "now",
		provider: "openai-compatible",
		model: "test-model",
		status: "completed",
		isScheduled: false,
		folder,
	};
}

beforeEach(() => {
	window.localStorage.clear();
});

afterEach(() => {
	window.localStorage.clear();
});

describe("session folders storage", () => {
	it("round-trips the folder list through the profile storage", () => {
		writeSessionFoldersToWindow([
			{ id: "folder_1", name: "Work" },
			{ id: "folder_2", name: "Home" },
		]);

		expect(readSessionFoldersFromWindow()).toEqual([
			{ id: "folder_1", name: "Work" },
			{ id: "folder_2", name: "Home" },
		]);
		expect(
			JSON.parse(
				window.localStorage.getItem(SESSION_FOLDERS_STORAGE_KEY) ?? "",
			),
		).toEqual([
			{ id: "folder_1", name: "Work" },
			{ id: "folder_2", name: "Home" },
		]);
	});

	it("drops malformed, empty and duplicated entries instead of failing", () => {
		const parsed = parseSessionFolders(
			JSON.stringify([
				{ id: "folder_1", name: "  Work   stuff " },
				{ id: "folder_1", name: "Duplicate id" },
				{ id: "", name: "No id" },
				{ id: "folder_2", name: "   " },
				{ id: "folder_3" },
				null,
				"string",
			]),
		);

		expect(parsed).toEqual([{ id: "folder_1", name: "Work stuff" }]);
	});

	it("treats missing or unparsable storage as no folders", () => {
		expect(parseSessionFolders(null)).toEqual([]);
		expect(parseSessionFolders("not json")).toEqual([]);
		expect(parseSessionFolders('{"id":"folder_1"}')).toEqual([]);
	});

	it("normalizes the folder list shared by the sidecar", () => {
		// Same rules as the local cache: the desktop profile may be edited by
		// another client, so its payload is validated before use.
		expect(
			normalizeSessionFolders([
				{ id: " folder_work ", name: " Work  stuff " },
				{ id: "folder_work", name: "Duplicate id" },
				{ id: "folder_2", name: 42 },
				"string",
			]),
		).toEqual([{ id: "folder_work", name: "Work stuff" }]);
		expect(normalizeSessionFolders(null)).toEqual([]);
		expect(normalizeSessionFolders({ folders: [] })).toEqual([]);
	});

	it("generates ids that do not collide with existing folders", () => {
		const existing = [{ id: "folder_m", name: "Taken" }];
		// 1699999999999 in base 36 ends with the same suffix used below.
		const id = createFolderId(existing, 1_700_000_000_000);
		expect(id).toMatch(/^folder_/);
		expect(
			createFolderId([...existing, { id, name: "A" }], 1_700_000_000_000),
		).not.toBe(id);
	});

	it("names new folders around the names already in use", () => {
		expect(nextFolderName([])).toBe("New folder");
		expect(nextFolderName([{ id: "a", name: "New folder" }])).toBe(
			"New folder 2",
		);
		expect(
			nextFolderName([
				{ id: "a", name: "new FOLDER" },
				{ id: "b", name: "New folder 2" },
			]),
		).toBe("New folder 3");
	});
});

describe("partitionThreadsByFolder", () => {
	const folders = [
		{ id: "folder_work", name: "Work" },
		{ id: "folder_empty", name: "Empty" },
	];

	it("keeps folder order, threads order and empty folders", () => {
		const result = partitionThreadsByFolder(
			[
				thread("plain-1"),
				thread("work-1", "folder_work"),
				thread("work-2", "folder_work"),
				thread("plain-2"),
			],
			folders,
		);

		expect(result.groups.map((group) => group.folder.id)).toEqual([
			"folder_work",
			"folder_empty",
		]);
		expect(result.groups[0]?.threads.map((item) => item.id)).toEqual([
			"work-1",
			"work-2",
		]);
		expect(result.groups[1]?.threads).toEqual([]);
		expect(result.unfoldered.map((item) => item.id)).toEqual([
			"plain-1",
			"plain-2",
		]);
	});

	it("returns sessions of a removed folder to the ordinary list", () => {
		const result = partitionThreadsByFolder(
			[thread("orphan", "folder_deleted"), thread("plain")],
			folders,
		);

		expect(result.unfoldered.map((item) => item.id)).toEqual([
			"orphan",
			"plain",
		]);
		expect(result.groups.every((group) => group.threads.length === 0)).toBe(
			true,
		);
	});
});
