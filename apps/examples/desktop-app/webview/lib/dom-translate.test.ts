// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadTranslator() {
	window.localStorage.setItem("decline.locale", "ru");
	vi.resetModules();
	return await import("./dom-translate");
}

describe("dom translation", () => {
	let stop: (() => void) | undefined;

	beforeEach(() => {
		document.body.innerHTML = "";
	});

	afterEach(() => {
		stop?.();
		stop = undefined;
		window.localStorage.clear();
	});

	it("translates text nodes and translatable attributes, keeping whitespace", async () => {
		document.body.innerHTML =
			'<button title="Retry" aria-label="Close">  Cancel  </button><input placeholder="Search sessions" /><p>Delete session?</p><p>Update ready: v2.0</p>';
		const { startDomTranslation } = await loadTranslator();
		stop = startDomTranslation();

		const button = document.body.querySelector("button");
		expect(button?.textContent).toBe("  Отмена  ");
		expect(button?.getAttribute("title")).toBe("Повторить");
		expect(button?.getAttribute("aria-label")).toBe("Закрыть");
		expect(
			document.body.querySelector("input")?.getAttribute("placeholder"),
		).toBe("Поиск сессий");
		const paragraphs = document.body.querySelectorAll("p");
		expect(paragraphs[0].textContent).toBe("Удалить сессию?");
		expect(paragraphs[1].textContent).toBe("Обновление готово: v2.0");
	});

	it("leaves user content, code and opted-out subtrees alone", async () => {
		document.body.innerHTML =
			'<textarea>Cancel</textarea><div contenteditable="true">Cancel</div><code>Cancel</code><div data-no-translate><span>Cancel</span></div><input aria-label="Close" />';
		const { startDomTranslation } = await loadTranslator();
		stop = startDomTranslation();

		expect(document.body.querySelector("textarea")?.value).toBe("Cancel");
		expect(document.body.querySelector("[contenteditable]")?.textContent).toBe(
			"Cancel",
		);
		expect(document.body.querySelector("code")?.textContent).toBe("Cancel");
		expect(
			document.body.querySelector("[data-no-translate]")?.textContent,
		).toBe("Cancel");
		// The input's aria-label is UI chrome and is still translated.
		expect(
			document.body.querySelector("input")?.getAttribute("aria-label"),
		).toBe("Закрыть");
	});

	it("translates content rendered after startup", async () => {
		const { startDomTranslation } = await loadTranslator();
		stop = startDomTranslation();

		const element = document.createElement("p");
		element.textContent = "Loading...";
		document.body.appendChild(element);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(element.textContent).toBe("Загрузка…");
	});

	it("rebrands Cline copy in English without any dictionary", async () => {
		window.localStorage.setItem("decline.locale", "en");
		vi.resetModules();
		const { startDomTranslation } = await import("./dom-translate");
		document.body.innerHTML =
			'<p>Sign in with Cline</p><button aria-label="Restart the Cline Hub">x</button>';
		stop = startDomTranslation();

		expect(document.body.querySelector("p")?.textContent).toBe(
			"Sign in with Decline",
		);
		expect(
			document.body.querySelector("button")?.getAttribute("aria-label"),
		).toBe("Restart the Decline Hub");
	});

	it("rebrands translated Russian strings and honours the opt-out", async () => {
		const { startDomTranslation } = await loadTranslator();
		document.body.innerHTML =
			"<p>Cline API key</p><div data-no-translate><span>Cline (original install)</span></div>";
		stop = startDomTranslation();

		expect(document.body.querySelector("p")?.textContent).toBe(
			"API-ключ Decline",
		);
		// The import card talks about the original Cline install and opts out.
		expect(
			document.body.querySelector("[data-no-translate]")?.textContent,
		).toBe("Cline (original install)");
	});

	it("stops translating once disposed", async () => {
		const { startDomTranslation } = await loadTranslator();
		const dispose = startDomTranslation();
		dispose();

		const element = document.createElement("p");
		element.textContent = "Loading...";
		document.body.appendChild(element);
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(element.textContent).toBe("Loading...");
	});
});
