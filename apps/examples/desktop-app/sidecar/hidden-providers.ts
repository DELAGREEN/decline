import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * Provider ids hidden from the chat provider/model pickers.
 *
 * Persisted in `<data dir>/settings/hidden-providers.json` as
 * `{ "providerIds": [...] }`. Unlike deleting a provider this keeps its
 * credentials/catalogue intact, so the user can flip the switch back in
 * Settings -> Providers (the settings view stays authoritative and always
 * lists the provider).
 */

export function hiddenProvidersPath(): string {
	return join(resolveClineDataDir(), "settings", "hidden-providers.json");
}

export function normalizeProviderIds(value: unknown): string[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const seen = new Set<string>();
	const providerIds: string[] = [];
	for (const entry of value) {
		if (typeof entry !== "string") {
			continue;
		}
		const id = entry.trim();
		if (!id || seen.has(id)) {
			continue;
		}
		seen.add(id);
		providerIds.push(id);
	}
	return providerIds;
}

export function readHiddenProviders(): string[] {
	try {
		const parsed = JSON.parse(readFileSync(hiddenProvidersPath(), "utf8")) as {
			providerIds?: unknown;
		};
		return normalizeProviderIds(parsed.providerIds);
	} catch {
		return [];
	}
}

export function writeHiddenProviders(value: unknown): string[] {
	const providerIds = normalizeProviderIds(value);
	const filePath = hiddenProvidersPath();
	const tempPath = `${filePath}.${process.pid}.tmp`;
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(
		tempPath,
		`${JSON.stringify({ providerIds }, null, 2)}\n`,
		"utf8",
	);
	renameSync(tempPath, filePath);
	return providerIds;
}

export function toggleHiddenProvider(
	providerId: unknown,
	hidden: boolean,
): string[] {
	const id = typeof providerId === "string" ? providerId.trim() : "";
	if (!id) {
		return readHiddenProviders();
	}
	const current = readHiddenProviders();
	const next = hidden
		? [...new Set([...current, id])]
		: current.filter((entry) => entry !== id);
	return writeHiddenProviders(next);
}
