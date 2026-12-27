// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Provider } from "@/lib/provider-schema";
import { ProviderDefinitionEditor } from "./provider-definition-editor";

const provider: Provider = {
	id: "plusvibeapi",
	name: "plusvibeapi",
	models: 2,
	color: "#000",
	letter: "PL",
	enabled: true,
	custom: true,
	baseUrl: "https://plusvibeapi.ru/v1",
	defaultModelId: "model-a",
	capabilities: ["vision"],
	modelList: [
		{ id: "model-a", name: "model-a" },
		{ id: "model-b", name: "model-b" },
	],
};

describe("ProviderDefinitionEditor", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => root.unmount());
		container.remove();
	});

	async function render(onUpdate: (update: unknown) => void) {
		await act(async () => {
			root.render(
				<ProviderDefinitionEditor onUpdate={onUpdate} provider={provider} />,
			);
		});
	}

	it("submits the chosen default model", async () => {
		const onUpdate = vi.fn();
		await render(onUpdate);

		const select = container.querySelector("select");
		expect(select?.value).toBe("model-a");
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(
				HTMLSelectElement.prototype,
				"value",
			)?.set;
			setter?.call(select, "model-b");
			select?.dispatchEvent(new Event("change", { bubbles: true }));
		});
		expect(onUpdate).toHaveBeenLastCalledWith({ defaultModelId: "model-b" });
	});

	it("toggles provider capability chips", async () => {
		const onUpdate = vi.fn();
		await render(onUpdate);

		const vision = [...container.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "vision",
		);
		await act(async () => {
			vision?.click();
		});
		// Clearing the last capability clears the stored list instead of
		// persisting an empty array.
		expect(onUpdate).toHaveBeenLastCalledWith({ capabilities: null });

		const reasoning = [...container.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "reasoning",
		);
		await act(async () => {
			reasoning?.click();
		});
		expect(onUpdate).toHaveBeenLastCalledWith({
			capabilities: ["vision", "reasoning"],
		});
	});

	it("submits the edited provider name on blur", async () => {
		const onUpdate = vi.fn();
		await render(onUpdate);

		const nameInput = container.querySelector<HTMLInputElement>(
			'input[placeholder="My Provider"]',
		);
		await act(async () => {
			const setter = Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set;
			setter?.call(nameInput, "Plus Vibe");
			nameInput?.dispatchEvent(new Event("input", { bubbles: true }));
			// React maps onBlur onto the bubbling focusout event.
			nameInput?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
		});
		expect(onUpdate).toHaveBeenLastCalledWith({ name: "Plus Vibe" });
	});
});
