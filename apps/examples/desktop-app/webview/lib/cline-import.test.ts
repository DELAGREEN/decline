import { describe, expect, it } from "vitest";
import {
	type ClineImportStatus,
	describeClineImportStatus,
} from "./cline-import";

const base: ClineImportStatus = {
	sourceDir: "/home/demo/.cline",
	targetDir: "/home/demo/.decline",
	sourceAvailable: true,
	targetHasData: false,
	lastImport: null,
};

describe("describeClineImportStatus", () => {
	it("names the missing source directory", () => {
		expect(describeClineImportStatus({ ...base, sourceAvailable: false })).toBe(
			"No Cline data found at /home/demo/.cline",
		);
	});

	it("reports data that was found but not imported yet", () => {
		expect(describeClineImportStatus(base)).toBe(
			"Found Cline data at /home/demo/.cline",
		);
	});

	it("reports the last import timestamp and source", () => {
		expect(
			describeClineImportStatus({
				...base,
				lastImport: {
					sourceDir: base.sourceDir,
					targetDir: base.targetDir,
					importedAt: "2026-12-27T21:30:45.000Z",
					copiedFiles: 3,
					skippedFiles: 0,
				},
			}),
		).toBe("Last imported 2026-12-27 21:30 UTC from /home/demo/.cline");
	});
});
