// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import { MODEL_SELECTION_STORAGE_KEY } from "@/lib/model-selection";
import { readProviderSectionInUse } from "./sections";

function rememberProvider(lastProvider: string) {
	window.localStorage.setItem(
		MODEL_SELECTION_STORAGE_KEY,
		JSON.stringify({ lastProvider, lastModelByProvider: {} }),
	);
}

describe("readProviderSectionInUse", () => {
	beforeEach(() => {
		window.localStorage.clear();
	});

	it("lands on the Cline account page by default", () => {
		expect(readProviderSectionInUse()).toBe("Account");
		rememberProvider("cline");
		expect(readProviderSectionInUse()).toBe("Account");
	});

	it("falls back to BYOK providers once the Cline provider is retired", () => {
		expect(readProviderSectionInUse({ canUseClineProvider: false })).toBe(
			"Providers",
		);
		rememberProvider("cline-pass");
		expect(readProviderSectionInUse({ canUseClineProvider: false })).toBe(
			"Providers",
		);
	});

	it("keeps the provider the chat actually uses", () => {
		rememberProvider("plusvibeapi");
		expect(readProviderSectionInUse({ canUseClineProvider: false })).toBe(
			"Providers",
		);
		expect(readProviderSectionInUse()).toBe("Providers");
	});
});
