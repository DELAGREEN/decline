"use client";

import { useSyncExternalStore } from "react";

/**
 * Clock format preference for timestamps across the desktop UI: follow the
 * system locale, force 12-hour (AM/PM) or force 24-hour. Stored in the
 * webview profile like the other interface preferences and applied live — no
 * reload, subscribers re-render on change.
 */
export type TimeFormatPreference = "system" | "12h" | "24h";

export const TIME_FORMAT_STORAGE_KEY = "cline.code.time-format.v1";

export const TIME_FORMAT_OPTIONS: readonly TimeFormatPreference[] = [
	"system",
	"12h",
	"24h",
];

export const DEFAULT_TIME_FORMAT: TimeFormatPreference = "system";

function isTimeFormatPreference(value: unknown): value is TimeFormatPreference {
	return value === "system" || value === "12h" || value === "24h";
}

let cachedTimeFormat: TimeFormatPreference | null = null;
const listeners = new Set<() => void>();

function readStoredTimeFormat(): TimeFormatPreference {
	try {
		const raw = window.localStorage.getItem(TIME_FORMAT_STORAGE_KEY);
		return isTimeFormatPreference(raw) ? raw : DEFAULT_TIME_FORMAT;
	} catch {
		return DEFAULT_TIME_FORMAT;
	}
}

export function getTimeFormat(): TimeFormatPreference {
	if (cachedTimeFormat === null) {
		cachedTimeFormat =
			typeof window === "undefined"
				? DEFAULT_TIME_FORMAT
				: readStoredTimeFormat();
	}
	return cachedTimeFormat;
}

export function setTimeFormat(next: TimeFormatPreference): void {
	if (!isTimeFormatPreference(next)) {
		return;
	}
	cachedTimeFormat = next;
	try {
		window.localStorage.setItem(TIME_FORMAT_STORAGE_KEY, next);
	} catch {
		// Private mode: the in-memory cache still applies for this session.
	}
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeTimeFormat(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useTimeFormat(): TimeFormatPreference {
	return useSyncExternalStore(
		subscribeTimeFormat,
		getTimeFormat,
		() => DEFAULT_TIME_FORMAT,
	);
}

/**
 * Intl `hourCycle` (plus the matching `hour` width) for a preference, so an
 * explicit 24-hour pick renders "09:05" and a 12-hour one "9:05 AM" whatever
 * the system locale says.
 */
export function timeFormatIntlOptions(format: TimeFormatPreference): {
	hour: "numeric" | "2-digit";
	hourCycle?: "h12" | "h23";
} {
	if (format === "24h") {
		return { hour: "2-digit", hourCycle: "h23" };
	}
	if (format === "12h") {
		return { hour: "numeric", hourCycle: "h12" };
	}
	return { hour: "numeric" };
}

/** Clock time ("14:05", "2:05 PM") following the stored preference. */
export function formatClockTime(
	value: Date | number | string,
	format: TimeFormatPreference = getTimeFormat(),
): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	return date.toLocaleTimeString(undefined, {
		...timeFormatIntlOptions(format),
		minute: "2-digit",
	});
}

/** Date + clock ("01.02.2026, 14:05") for tooltips, same preference. */
export function formatDateTime(
	value: Date | number | string,
	format: TimeFormatPreference = getTimeFormat(),
): string {
	const date = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(date.getTime())) {
		return "";
	}
	return date.toLocaleString(undefined, {
		...timeFormatIntlOptions(format),
		minute: "2-digit",
	});
}
