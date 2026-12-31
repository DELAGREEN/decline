import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	generateMobileAccessToken,
	getMobileAccessInfo,
	isLanExposed,
	mobileAccessSettingsPath,
	readMobileAccessSettings,
	resolveMobileWebConfig,
	setRuntimeLanExposed,
	setRuntimeTlsActive,
	updateMobileAccessSettings,
	writeMobileAccessSettings,
} from "./mobile-access";

describe("mobile access settings", () => {
	let root: string;
	let previousDataDir: string | undefined;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "mobile-access-test-"));
		previousDataDir = process.env.CLINE_DATA_DIR;
		process.env.CLINE_DATA_DIR = root;
	});

	afterEach(() => {
		if (previousDataDir === undefined) {
			delete process.env.CLINE_DATA_DIR;
		} else {
			process.env.CLINE_DATA_DIR = previousDataDir;
		}
		rmSync(root, { recursive: true, force: true });
	});

	it("is disabled by default", () => {
		expect(readMobileAccessSettings()).toEqual({
			enabled: false,
			token: "",
			tls: false,
		});
		expect(mobileAccessSettingsPath()).toBe(
			path.join(root, "settings", "mobile-access.json"),
		);
	});

	it("creates a token when access is first enabled", () => {
		const info = updateMobileAccessSettings({ enabled: true });

		expect(info.enabled).toBe(true);
		expect(info.token.length).toBeGreaterThanOrEqual(16);
		expect(readMobileAccessSettings()).toEqual({
			enabled: true,
			token: info.token,
			tls: false,
		});
		expect(info.loopbackUrl).toContain(`?token=${info.token}`);
	});

	it("keeps the token across updates and replaces it on request", () => {
		const first = updateMobileAccessSettings({ enabled: true });
		const disabled = updateMobileAccessSettings({ enabled: false });
		expect(disabled.token).toBe(first.token);

		const regenerated = updateMobileAccessSettings({ regenerateToken: true });
		expect(regenerated.token).not.toBe(first.token);
		expect(regenerated.enabled).toBe(false);
	});

	it("builds pairing links for the configured port", () => {
		writeMobileAccessSettings({ enabled: true, token: "tok", tls: false });
		const info = getMobileAccessInfo();

		expect(info.loopbackUrl).toBe(`http://127.0.0.1:${info.port}/?token=tok`);
		for (const url of info.urls) {
			expect(url).toMatch(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/\?token=tok$/);
		}
	});

	it("switches the pairing links to https on the TLS port when TLS is on", () => {
		writeMobileAccessSettings({ enabled: true, token: "tok", tls: true });
		try {
			setRuntimeTlsActive(true);
			const info = getMobileAccessInfo();
			expect(info.tls).toBe(true);
			expect(info.tlsActive).toBe(true);
			expect(info.tlsPort).toBe(info.port + 1);
			expect(info.loopbackUrl).toBe(`http://127.0.0.1:${info.port}/?token=tok`);
			for (const url of info.urls) {
				expect(url).toBe(
					`https://${new URL(url).hostname}:${info.tlsPort}/?token=tok`,
				);
			}
			expect(info.caCertificateUrl).toMatch(
				new RegExp(`^https://[0-9.]+:${info.tlsPort}/ca.crt$`),
			);
		} finally {
			setRuntimeTlsActive(null);
		}
	});

	it("detects whether the sidecar is bound to a LAN interface", () => {
		expect(isLanExposed("127.0.0.1")).toBe(false);
		expect(isLanExposed("localhost")).toBe(false);
		expect(isLanExposed("0.0.0.0")).toBe(true);
		expect(isLanExposed("192.168.1.5")).toBe(true);
	});

	it("reports the runtime rebind state to the settings API", () => {
		// The listener is rebound live when the toggle changes, so the reported
		// state follows the rebind rather than the launch-time host.
		try {
			setRuntimeLanExposed(true);
			expect(isLanExposed()).toBe(true);
			expect(getMobileAccessInfo().lanExposed).toBe(true);
			// An explicit host stays a pure check.
			expect(isLanExposed("127.0.0.1")).toBe(false);

			setRuntimeLanExposed(false);
			expect(isLanExposed()).toBe(false);
			expect(getMobileAccessInfo().lanExposed).toBe(false);
		} finally {
			setRuntimeLanExposed(null);
		}
		expect(isLanExposed()).toBe(false);
	});

	it("resolves the web config from settings when the web dir is present", () => {
		const webDir = path.join(root, "out");
		writeMobileAccessSettings({ enabled: true, token: "tok", tls: false });

		expect(
			resolveMobileWebConfig({ CLINE_SIDECAR_WEB_DIR: webDir }),
		).toBeNull();

		// The directory must exist for serving to start.
		mkdirSync(webDir, { recursive: true });
		expect(resolveMobileWebConfig({ CLINE_SIDECAR_WEB_DIR: webDir })).toEqual({
			webDir,
			token: "tok",
		});

		// Disabling access turns serving off even with the directory present.
		updateMobileAccessSettings({ enabled: false });
		expect(
			resolveMobileWebConfig({ CLINE_SIDECAR_WEB_DIR: webDir }),
		).toBeNull();

		// An explicit env token still works for dev/test without settings.
		expect(
			resolveMobileWebConfig({
				CLINE_SIDECAR_WEB_DIR: webDir,
				CLINE_SIDECAR_MOBILE_TOKEN: "dev",
			}),
		).toEqual({ webDir, token: "dev" });
	});

	it("generates URL-safe tokens", () => {
		for (let index = 0; index < 5; index += 1) {
			expect(generateMobileAccessToken()).toMatch(/^[A-Za-z0-9_-]+$/);
		}
	});
});
