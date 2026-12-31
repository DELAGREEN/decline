/**
 * Provider ids hidden from the chat provider/model pickers.
 *
 * The list lives in `<data dir>/settings/hidden-providers.json` and is fetched
 * through the `get_hidden_providers` sidecar command, so every client of this
 * install (desktop window and paired phone) hides the same providers. Settings
 * -> Providers still lists them, its "Show in provider lists" switch toggles a
 * provider on/off via `set_provider_hidden`.
 */

export function normalizeHiddenProviderIds(value: unknown): string[] {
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
