// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
	ALL_SESSION_ENVIRONMENTS,
	buildSessionEnvironmentOptions,
	readSessionEnvironmentFilterFromWindow,
	SESSION_ENVIRONMENT_FILTER_STORAGE_KEY,
	writeSessionEnvironmentFilterToWindow,
} from "./session-environment-filter";

const localhostProfile = {
	id: "env-localhost",
	name: "Хост (localhost)",
	host: "127.0.0.1",
};

describe("session environment filter", () => {
	afterEach(() => {
		window.localStorage.clear();
	});

	it("defaults to all environments and remembers a chosen one", () => {
		expect(readSessionEnvironmentFilterFromWindow()).toBe(
			ALL_SESSION_ENVIRONMENTS,
		);

		writeSessionEnvironmentFilterToWindow(localhostProfile.id);

		expect(
			window.localStorage.getItem(SESSION_ENVIRONMENT_FILTER_STORAGE_KEY),
		).toBe(localhostProfile.id);
		expect(readSessionEnvironmentFilterFromWindow()).toBe(localhostProfile.id);
	});

	it("resets to all environments when stored empty", () => {
		writeSessionEnvironmentFilterToWindow("  ");

		expect(
			window.localStorage.getItem(SESSION_ENVIRONMENT_FILTER_STORAGE_KEY),
		).toBe(ALL_SESSION_ENVIRONMENTS);
	});

	it("offers Local, every saved profile and environments named by sessions", () => {
		const options = buildSessionEnvironmentOptions(
			[localhostProfile],
			[
				{
					environmentId: "local",
					remoteEnvironment: undefined,
				},
				{
					environmentId: localhostProfile.id,
					remoteEnvironment: { id: localhostProfile.id, name: "Host" },
				},
				{
					// Profile already deleted: the session still names its host.
					environmentId: "env-gone",
					remoteEnvironment: { id: "env-gone", host: "box.internal" },
				},
			],
		);

		expect(options).toEqual([
			{ id: "local", label: "Local" },
			{ id: "env-localhost", label: "Хост (localhost)" },
			{ id: "env-gone", label: "box.internal" },
		]);
	});
});
