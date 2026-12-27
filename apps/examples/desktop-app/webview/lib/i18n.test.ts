// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function setNavigatorLanguage(value: string) {
	Object.defineProperty(window.navigator, "language", {
		value,
		configurable: true,
	});
}

describe("i18n", () => {
	beforeEach(() => {
		window.localStorage.clear();
		vi.resetModules();
	});

	afterEach(() => {
		setNavigatorLanguage("en-US");
	});

	it("follows the UI language on first run", async () => {
		setNavigatorLanguage("ru-RU");
		const { getLocale, translate } = await import("./i18n");
		expect(getLocale()).toBe("ru");
		expect(translate("Settings")).toBe("Настройки");
		expect(translate("This sentence is not in the dictionary")).toBe(
			"This sentence is not in the dictionary",
		);
	});

	it("prefers a stored choice over the system language", async () => {
		setNavigatorLanguage("en-US");
		window.localStorage.setItem("decline.locale", "ru");
		const { getLocale, translate } = await import("./i18n");
		expect(getLocale()).toBe("ru");
		expect(translate("Retry")).toBe("Повторить");
	});

	it("keeps English for non-Russian systems", async () => {
		setNavigatorLanguage("de-DE");
		const { getLocale, t, translate } = await import("./i18n");
		expect(getLocale()).toBe("en");
		expect(translate("Settings")).toBe("Settings");
		expect(
			t("Imported {copied} files ({skipped} skipped).", {
				copied: 2,
				skipped: 1,
			}),
		).toBe("Imported 2 files (1 skipped).");
	});

	it("translates parameterised sentences and fills placeholders", async () => {
		window.localStorage.setItem("decline.locale", "ru");
		const { t, translate } = await import("./i18n");
		expect(
			t("Imported {copied} files ({skipped} skipped).", {
				copied: 5,
				skipped: 2,
			}),
		).toBe("Импортировано файлов: 5 (пропущено: 2).");
		expect(translate("Update ready: v1.2.3")).toBe("Обновление готово: v1.2.3");
		expect(translate("Imported 3 sessions.")).toBe("Импортировано сессий: 3.");
		expect(
			translate(
				'Missing API key for provider "x". Add credentials in Settings, or switch providers.',
			),
		).toBe(
			"Нет API-ключа для провайдера «x». Добавьте учётные данные в настройках или смените провайдера.",
		);
	});

	it("persists a locale change", async () => {
		window.localStorage.setItem("decline.locale", "ru");
		const { setLocale } = await import("./i18n");
		setLocale("en");
		expect(window.localStorage.getItem("decline.locale")).toBe("en");
	});

	it("leaves brand renaming to the DOM pass", async () => {
		setNavigatorLanguage("en-US");
		const english = await import("./i18n");
		expect(english.translate("Cline Hub")).toBe("Cline Hub");

		window.localStorage.setItem("decline.locale", "ru");
		vi.resetModules();
		const russian = await import("./i18n");
		// Translated, but the brand stays as written; the DOM pass rebrands it.
		expect(russian.translate("Cline API key")).toBe("API-ключ Cline");
	});
});
