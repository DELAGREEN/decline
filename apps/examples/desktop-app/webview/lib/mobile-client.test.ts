// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { isMobileRemoteClient } from "./mobile-client";

describe("isMobileRemoteClient", () => {
	afterEach(() => {
		delete (window as unknown as Record<string, unknown>)
			.__DECLINE_MOBILE_CLIENT__;
	});

	it("is false for the bundled desktop webview", () => {
		expect(isMobileRemoteClient()).toBe(false);
	});

	it("is true when the sidecar served the page to a paired device", () => {
		(window as unknown as Record<string, unknown>).__DECLINE_MOBILE_CLIENT__ =
			true;
		expect(isMobileRemoteClient()).toBe(true);
	});

	it("ignores non-boolean flags", () => {
		(window as unknown as Record<string, unknown>).__DECLINE_MOBILE_CLIENT__ =
			"1";
		expect(isMobileRemoteClient()).toBe(false);
	});
});
