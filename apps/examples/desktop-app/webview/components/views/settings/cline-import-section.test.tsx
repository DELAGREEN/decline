// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClineImportReport, ClineImportStatus } from "@/lib/cline-import";
import { ClineImportSection } from "./cline-import-section";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: vi.fn(() => () => {}) },
}));

const status: ClineImportStatus = {
	sourceDir: "/home/demo/.cline",
	targetDir: "/home/demo/.decline",
	sourceAvailable: true,
	targetHasData: false,
	lastImport: null,
};

const report: ClineImportReport = {
	sourceDir: "/home/demo/.cline",
	targetDir: "/home/demo/.decline",
	importedAt: "2026-12-27T21:30:00.000Z",
	copiedFiles: 12,
	skippedFiles: 1,
	copiedEntries: ["data/settings", "data/sessions"],
	missingEntries: ["cron"],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	invoke.mockReset();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

async function render() {
	await act(async () => {
		root.render(<ClineImportSection />);
	});
	await act(async () => {
		await Promise.resolve();
	});
}

function click(label: string) {
	const button = [...container.querySelectorAll("button")].find((element) =>
		element.textContent?.includes(label),
	);
	if (!button) throw new Error(`no button "${label}"`);
	act(() => button.click());
}

describe("ClineImportSection", () => {
	it("shows where the original Cline data lives", async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === "cline_import_status") return status;
			throw new Error(`unexpected command ${command}`);
		});
		await render();
		expect(invoke).toHaveBeenCalledWith("cline_import_status", {});
		expect(container.textContent).toContain(
			"Found Cline data at /home/demo/.cline",
		);
		expect(container.textContent).toContain("/home/demo/.decline");
	});

	it("imports and offers a restart", async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === "cline_import_status") return status;
			if (command === "import_from_cline") return report;
			if (command === "relaunch_app") return null;
			throw new Error(`unexpected command ${command}`);
		});
		await render();

		await act(async () => {
			click("Import from Cline");
			await Promise.resolve();
		});
		expect(invoke).toHaveBeenCalledWith(
			"import_from_cline",
			{ overwrite: false },
			expect.anything(),
		);
		expect(container.textContent).toContain("Imported 12 files (1 skipped).");

		await act(async () => {
			click("Restart Decline");
			await Promise.resolve();
		});
		expect(invoke).toHaveBeenCalledWith("relaunch_app");
	});

	it("surfaces a failed import", async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === "cline_import_status") return status;
			if (command === "import_from_cline") {
				throw new Error("No Cline data found at /home/demo/.cline.");
			}
			throw new Error(`unexpected command ${command}`);
		});
		await render();

		await act(async () => {
			click("Import from Cline");
			await Promise.resolve();
		});
		expect(container.textContent).toContain("No Cline data found");
	});
});
