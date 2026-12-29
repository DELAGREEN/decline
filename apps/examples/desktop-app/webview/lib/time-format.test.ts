// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_TIME_FORMAT,
	formatClockTime,
	formatDateTime,
	getTimeFormat,
	setTimeFormat,
	subscribeTimeFormat,
	TIME_FORMAT_STORAGE_KEY,
	timeFormatIntlOptions,
} from "./time-format";

describe("time format preference", () => {
	afterEach(() => {
		setTimeFormat(DEFAULT_TIME_FORMAT);
		window.localStorage.clear();
	});

	it("defaults to the system locale and remembers the chosen format", () => {
		expect(getTimeFormat()).toBe(DEFAULT_TIME_FORMAT);

		setTimeFormat("24h");

		expect(window.localStorage.getItem(TIME_FORMAT_STORAGE_KEY)).toBe("24h");
		expect(getTimeFormat()).toBe("24h");
	});

	it("notifies subscribers when the format changes", () => {
		const listener = vi.fn();
		const unsubscribe = subscribeTimeFormat(listener);

		setTimeFormat("12h");
		expect(listener).toHaveBeenCalledTimes(1);

		unsubscribe();
		setTimeFormat("24h");
		expect(listener).toHaveBeenCalledTimes(1);
	});

	it("maps the preference onto Intl hour options", () => {
		expect(timeFormatIntlOptions("system")).toEqual({ hour: "numeric" });
		expect(timeFormatIntlOptions("12h")).toEqual({
			hour: "numeric",
			hourCycle: "h12",
		});
		expect(timeFormatIntlOptions("24h")).toEqual({
			hour: "2-digit",
			hourCycle: "h23",
		});
	});

	it("formats a 24-hour clock regardless of the system locale", () => {
		const morning = new Date(2026, 0, 2, 9, 5, 0);
		const evening = new Date(2026, 0, 2, 21, 5, 0);

		expect(formatClockTime(morning, "24h")).toBe("09:05");
		expect(formatClockTime(evening, "24h")).toBe("21:05");
	});

	it("formats a 12-hour clock with AM/PM", () => {
		const morning = new Date(2026, 0, 2, 9, 5, 0);
		const evening = new Date(2026, 0, 2, 21, 5, 0);

		expect(formatClockTime(morning, "12h").toLowerCase()).toContain("9:05");
		expect(formatClockTime(morning, "12h").toLowerCase()).toContain("am");
		expect(formatClockTime(evening, "12h").toLowerCase()).toContain("9:05");
		expect(formatClockTime(evening, "12h").toLowerCase()).toContain("pm");
	});

	it("keeps the preference in date-time tooltips", () => {
		const evening = new Date(2026, 0, 2, 21, 5, 0);

		const text = formatDateTime(evening, "24h");
		expect(text).toContain("21:05");
		expect(text).not.toMatch(/\b(am|pm)\b/i);
	});

	it("returns an empty string for invalid dates", () => {
		expect(formatClockTime(new Date("nope"), "24h")).toBe("");
		expect(formatDateTime(new Date("nope"), "12h")).toBe("");
	});
});
