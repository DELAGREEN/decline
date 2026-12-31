import { randomBytes } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";
import { SIDECAR_HOST, SIDECAR_PORT, SIDECAR_TLS_PORT } from "./types";

/**
 * Persistent "mobile access" configuration for the LAN web client.
 *
 * Stored in `<data dir>/settings/mobile-access.json`:
 *   { "enabled": boolean, "token": string, "tls": boolean }
 *
 * `enabled` is also read by the Tauri shell at launch to decide whether the
 * sidecar should bind to the LAN (`CLINE_SIDECAR_HOST=0.0.0.0`) and where the
 * built web UI lives (`CLINE_SIDECAR_WEB_DIR`). The desktop settings UI edits
 * it through the `get_mobile_access` / `set_mobile_access` commands.
 */

export const MOBILE_WEB_DIR_ENV = "CLINE_SIDECAR_WEB_DIR";
/** Dev/test override: enables the LAN web UI without a settings file. */
export const MOBILE_TOKEN_ENV = "CLINE_SIDECAR_MOBILE_TOKEN";

export type MobileAccessSettings = {
	enabled: boolean;
	token: string;
	/** Serve the paired-device page over HTTPS (self-signed local CA). */
	tls: boolean;
};

export type MobileAccessInfo = {
	enabled: boolean;
	token: string;
	/** HTTPS is on: pairing links use `https://` on `tlsPort`. */
	tls: boolean;
	/** True when the HTTPS listener is up right now. */
	tlsActive: boolean;
	/** Port of the HTTPS listener (beside the plain HTTP `port`). */
	tlsPort: number;
	/** Where a phone downloads the local CA certificate to trust it. */
	caCertificateUrl: string;
	port: number;
	/** Pairing link for this machine (loopback works over `adb reverse`). */
	loopbackUrl: string;
	/** Pairing links for each LAN address of this machine. */
	urls: string[];
	/** True when the sidecar is bound to a non-loopback interface. */
	lanExposed: boolean;
	/** True when the built web UI is reachable (webDir configured + present). */
	webUiAvailable: boolean;
	/** True when the built web UI directory was found at all. */
	webUiPresent: boolean;
};

export function mobileAccessSettingsPath(): string {
	return join(resolveClineDataDir(), "settings", "mobile-access.json");
}

export function generateMobileAccessToken(): string {
	return randomBytes(18).toString("base64url");
}

export function readMobileAccessSettings(): MobileAccessSettings {
	try {
		const parsed = JSON.parse(
			readFileSync(mobileAccessSettingsPath(), "utf8"),
		) as { enabled?: unknown; token?: unknown; tls?: unknown };
		return {
			enabled: parsed.enabled === true,
			token: typeof parsed.token === "string" ? parsed.token : "",
			tls: parsed.tls === true,
		};
	} catch {
		return { enabled: false, token: "", tls: false };
	}
}

export function writeMobileAccessSettings(
	settings: MobileAccessSettings,
): void {
	const filePath = mobileAccessSettingsPath();
	const tempPath = `${filePath}.${process.pid}.tmp`;
	mkdirSync(dirname(filePath), { recursive: true });
	writeFileSync(
		tempPath,
		`${JSON.stringify(
			{ enabled: settings.enabled, token: settings.token, tls: settings.tls },
			null,
			2,
		)}
`,
		"utf8",
	);
	renameSync(tempPath, filePath);
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/**
 * Runtime bind state. `Settings -> Mobile access` toggles the LAN listener
 * without restarting the app: the sidecar rebinds and records the result here,
 * so the settings API reflects the live listener instead of the value the
 * process inherited from `CLINE_SIDECAR_HOST` at launch. `null` means "use the
 * launch-time host".
 */
let runtimeLanExposed: boolean | null = null;

export function setRuntimeLanExposed(exposed: boolean | null): void {
	runtimeLanExposed = exposed;
}

/**
 * Runtime TLS listener state, mirroring `runtimeLanExposed`: `null` falls back
 * to the persisted setting (launch-time), `true`/`false` is the listener as it
 * is bound right now.
 */
let runtimeTlsActive: boolean | null = null;

export function setRuntimeTlsActive(active: boolean | null): void {
	runtimeTlsActive = active;
}

export function isTlsActive(): boolean {
	if (runtimeTlsActive !== null) return runtimeTlsActive;
	const settings = readMobileAccessSettings();
	return settings.enabled && settings.tls;
}

export function isLanExposed(host?: string): boolean {
	// An explicit host is a pure check (tests, diagnostics); the no-arg call
	// answers "is this running sidecar reachable from the LAN right now?".
	if (host !== undefined) return !LOOPBACK_HOSTS.has(host.trim());
	if (runtimeLanExposed !== null) return runtimeLanExposed;
	return !LOOPBACK_HOSTS.has(SIDECAR_HOST.trim());
}

export function listLanAddresses(): string[] {
	const addresses: string[] = [];
	const interfaces = networkInterfaces();
	for (const entries of Object.values(interfaces)) {
		for (const entry of entries ?? []) {
			if (entry.family === "IPv4" && !entry.internal) {
				addresses.push(entry.address);
			}
		}
	}
	return addresses;
}

export function mobileAccessUrl(
	host: string,
	port: number,
	token: string,
	tls = false,
): string {
	return `${tls ? "https" : "http"}://${host}:${port}/?token=${encodeURIComponent(token)}`;
}

export function getMobileAccessInfo(): MobileAccessInfo {
	const settings = readMobileAccessSettings();
	const token = settings.token;
	const tls = settings.tls;
	const lanAddresses = listLanAddresses();
	return {
		enabled: settings.enabled,
		token,
		tls,
		tlsActive: isTlsActive(),
		tlsPort: SIDECAR_TLS_PORT,
		caCertificateUrl:
			lanAddresses.length > 0
				? `https://${lanAddresses[0]}:${SIDECAR_TLS_PORT}/ca.crt`
				: "",
		port: SIDECAR_PORT,
		// Loopback stays plain http: `localhost` is a secure context already
		// and the `adb reverse` workflow does not need a certificate.
		loopbackUrl: token ? mobileAccessUrl("127.0.0.1", SIDECAR_PORT, token) : "",
		urls: token
			? lanAddresses.map((address) =>
					mobileAccessUrl(
						address,
						tls ? SIDECAR_TLS_PORT : SIDECAR_PORT,
						token,
						tls,
					),
				)
			: [],
		lanExposed: isLanExposed(),
		webUiAvailable: resolveMobileWebDir() !== null,
		webUiPresent: resolveMobileWebDir(true) !== null,
	};
}

export type MobileAccessPatch = {
	enabled?: boolean;
	regenerateToken?: boolean;
	tls?: boolean;
};

/**
 * Applies a settings patch. Enabling the feature also makes sure a token
 * exists; `regenerateToken` replaces it (paired devices must re-pair).
 */
export function updateMobileAccessSettings(
	patch: MobileAccessPatch,
): MobileAccessInfo {
	const current = readMobileAccessSettings();
	const next: MobileAccessSettings = {
		enabled:
			typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
		token:
			patch.regenerateToken || !current.token
				? generateMobileAccessToken()
				: current.token,
		tls: typeof patch.tls === "boolean" ? patch.tls : current.tls,
	};
	writeMobileAccessSettings(next);
	return getMobileAccessInfo();
}

/**
 * Locates the built web UI (`webview/out`). `presentOnly` just reports the
 * configured path, without requiring the directory to exist.
 */
export function resolveMobileWebDir(
	presentOnly = false,
	env: NodeJS.ProcessEnv = process.env,
): string | null {
	const configured = env[MOBILE_WEB_DIR_ENV]?.trim();
	if (configured && (presentOnly || existsSync(configured))) {
		return configured;
	}
	return null;
}

/**
 * Returns the pairing token for the LAN web UI, or null when serving is off.
 * Dev/test override: `CLINE_SIDECAR_MOBILE_TOKEN` enables it without settings.
 */
export function resolveMobileWebConfig(
	env: NodeJS.ProcessEnv = process.env,
): { webDir: string; token: string } | null {
	const webDir = resolveMobileWebDir(false, env);
	if (!webDir) return null;
	const envToken = env[MOBILE_TOKEN_ENV]?.trim();
	if (envToken) return { webDir, token: envToken };
	const settings = readMobileAccessSettings();
	if (!settings.enabled || !settings.token) return null;
	return { webDir, token: settings.token };
}
