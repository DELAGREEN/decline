"use client";

import { useSyncExternalStore } from "react";
import { RU_PATTERNS, RU_STRINGS } from "./locale-ru";

/**
 * Lightweight UI localisation for the desktop webview.
 *
 * The upstream UI hard-codes its English copy across ~200 components, so
 * localisation is dictionary-driven instead of a `t()` call per string:
 * `translate()` maps an exact English string (or a parameterised pattern)
 * onto its translation, and `startDomTranslation()` applies it to the live
 * DOM. Strings without an entry stay in English.
 */
export type Locale = "en" | "ru";

const STORAGE_KEY = "decline.locale";

let cachedLocale: Locale | null = null;
const listeners = new Set<() => void>();

function readStoredLocale(): Locale | null {
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		return raw === "ru" || raw === "en" ? raw : null;
	} catch {
		return null;
	}
}

function detectLocale(): Locale {
	if (typeof window === "undefined") {
		return "en";
	}
	const stored = readStoredLocale();
	if (stored) {
		return stored;
	}
	// First run follows the UI language, like every other desktop app.
	const language = window.navigator.language?.toLowerCase() ?? "";
	return language.startsWith("ru") ? "ru" : "en";
}

export function getLocale(): Locale {
	if (cachedLocale === null) {
		cachedLocale = detectLocale();
	}
	return cachedLocale;
}

/**
 * Persists the choice and reloads the window: the DOM translator only ever
 * rewrites English source text, so a reload is the cleanest way to switch
 * back to English (and re-translate everything when switching to Russian).
 */
export function setLocale(next: Locale): void {
	cachedLocale = next;
	try {
		window.localStorage.setItem(STORAGE_KEY, next);
	} catch {
		// Private mode or blocked storage: the reload still applies the locale
		// for this session through the cache.
	}
	for (const listener of listeners) {
		listener();
	}
	try {
		window.location.reload();
	} catch {
		// jsdom and other non-browser hosts have nothing to reload.
	}
}

export function subscribeLocale(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useLocale(): Locale {
	return useSyncExternalStore(subscribeLocale, getLocale, () => "en" as Locale);
}

/**
 * Translates one exact English string (or applies the first matching pattern).
 * Brand renaming is not done here: the DOM pass applies `rebrandText` to what
 * it renders, so components that translate themselves (the Cline import
 * section, which deliberately talks about the original Cline install) keep
 * the upstream name.
 */
export function translate(text: string): string {
	if (getLocale() === "ru") {
		const direct = RU_STRINGS[text];
		if (direct !== undefined) {
			return direct;
		}
		for (const rule of RU_PATTERNS) {
			if (rule.pattern.test(text)) {
				return text.replace(rule.pattern, rule.replace);
			}
		}
	}
	return text;
}

/**
 * Translation helper for components: translates `text` and substitutes
 * `{name}` placeholders so a sentence stays one dictionary entry.
 */
export function t(
	text: string,
	params?: Record<string, string | number>,
): string {
	let out = translate(text);
	if (params) {
		for (const [key, value] of Object.entries(params)) {
			out = out.replaceAll(`{${key}}`, String(value));
		}
	}
	return out;
}
