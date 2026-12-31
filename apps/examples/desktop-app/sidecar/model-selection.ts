import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * "Last chosen provider/model" state shared by every client of this desktop
 * install.
 *
 * The chat composer remembered the last provider and per-provider model in the
 * window's `localStorage`, which a paired phone/browser (different origin)
 * cannot see - so a new chat on the phone started with whatever the first
 * enabled provider was (usually "openai-compatible") instead of the provider
 * still selected on the desktop. The selection is now persisted here instead:
 *
 *   `<data dir>/settings/model-selection.json`
 *   `{ lastProvider, lastModelByProvider: { [providerId]: modelId } }`
 *
 * The webview mirrors it into `localStorage` as a cache and migrates the old
 * local selection on first run (see `model-selection` in the webview).
 */

export type StoredModelSelection = {
	lastProvider: string;
	lastModelByProvider: Record<string, string>;
};

export function modelSelectionPath(): string {
	return join(resolveClineDataDir(), "settings", "model-selection.json");
}

function sanitizeStringRecord(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return {};
	}
	return Object.fromEntries(
		Object.entries(value).filter(
			([key, entry]) =>
				typeof key === "string" &&
				typeof entry === "string" &&
				entry.trim().length > 0,
		),
	);
}

export function normalizeModelSelection(value: unknown): StoredModelSelection {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { lastProvider: "", lastModelByProvider: {} };
	}
	const shaped = value as {
		lastProvider?: unknown;
		lastModelByProvider?: unknown;
	};
	return {
		lastProvider:
			typeof shaped.lastProvider === "string" ? shaped.lastProvider.trim() : "",
		lastModelByProvider: sanitizeStringRecord(shaped.lastModelByProvider),
	};
}

export function readModelSelection(): StoredModelSelection {
	try {
		return normalizeModelSelection(
			JSON.parse(readFileSync(modelSelectionPath(), "utf8")),
		);
	} catch {
		return { lastProvider: "", lastModelByProvider: {} };
	}
}

export function writeModelSelection(value: unknown): StoredModelSelection {
	const selection = normalizeModelSelection(value);
	const filePath = modelSelectionPath();
	const tempPath = `${filePath}.${process.pid}.tmp`;
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(tempPath, `${JSON.stringify(selection, null, 2)}\n`, "utf8");
	renameSync(tempPath, filePath);
	return selection;
}
