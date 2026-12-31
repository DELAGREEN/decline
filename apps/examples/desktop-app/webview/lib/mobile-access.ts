/**
 * Shape returned by the sidecar's `get_mobile_access` / `set_mobile_access`
 * commands (see `sidecar/mobile-access.ts`).
 */
export type MobileAccessInfo = {
	enabled: boolean;
	token: string;
	/** HTTPS is enabled: LAN pairing links use `https://` on `tlsPort`. */
	tls: boolean;
	/** True when the HTTPS listener is up right now. */
	tlsActive: boolean;
	/** Port of the HTTPS listener (beside the plain HTTP `port`). */
	tlsPort: number;
	/** Where a phone downloads the local CA certificate to trust it. */
	caCertificateUrl: string;
	port: number;
	/** Pairing link for this machine (loopback; works over `adb reverse`). */
	loopbackUrl: string;
	/** Pairing links for each LAN address of this machine. */
	urls: string[];
	/** True when the sidecar is bound to a non-loopback interface. */
	lanExposed: boolean;
	/** True when the built web UI is reachable. */
	webUiAvailable: boolean;
	/** True when the built web UI directory was found at all. */
	webUiPresent: boolean;
};

/** The link to hand to a phone: LAN address when exposed, else loopback. */
export function primaryPairingUrl(info: MobileAccessInfo): string {
	if (info.lanExposed && info.urls.length > 0) {
		return info.urls[0];
	}
	return info.loopbackUrl;
}

/** Every link worth showing: LAN addresses first, loopback last. */
export function pairingLinks(info: MobileAccessInfo): string[] {
	// While the sidecar is still bound to loopback (restart pending) the LAN
	// addresses cannot be reached yet — only list links that work now.
	if (!info.lanExposed) {
		return info.loopbackUrl ? [info.loopbackUrl] : [];
	}
	const links = [...info.urls];
	if (info.loopbackUrl) links.push(info.loopbackUrl);
	return links;
}

/** Enabling access on a loopback-only sidecar needs an app restart. */
export function needsRestartForLan(info: MobileAccessInfo): boolean {
	return info.enabled && !info.lanExposed;
}
