// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WelcomeSetupNotice } from "./welcome-setup-notice";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: vi.fn(() => () => {}) },
}));

describe("WelcomeSetupNotice", () => {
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

	async function render(snapshot: unknown) {
		invoke.mockResolvedValue(snapshot);
		await act(async () => {
			root.render(
				<WelcomeSetupNotice
					onOpenModelSettings={vi.fn()}
					onOpenSetup={vi.fn()}
				/>,
			);
		});
		await act(async () => {
			await Promise.resolve();
		});
	}

	it("offers the Cline sign-in while that provider is available", async () => {
		await render({ flags: {} });
		expect(container.textContent).toContain(
			"Sign in with Cline or add an API key",
		);
	});

	it("drops the Cline sign-in once the provider is retired", async () => {
		await render({ flags: {}, clineProviderStage: { stage: "removed" } });
		expect(container.textContent).toContain(
			"Add an API key or connect a local model",
		);
		expect(container.textContent).not.toContain("Sign in with Cline");
	});
});
