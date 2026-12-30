/**
 * The sidecar can serve this UI to a paired phone/browser on the local
 * network (see sidecar/mobile-web.ts). Those pages get
 * `window.__DECLINE_MOBILE_CLIENT__ = true` injected into index.html.
 *
 * A remote client is a control surface for an already-configured desktop, so
 * it must not run the first-run onboarding (providers, API keys and history
 * live on the desktop) or the "what's new" dialog.
 */
export function isMobileRemoteClient(): boolean {
	if (typeof window === "undefined") return false;
	return (
		(window as unknown as Record<string, unknown>).__DECLINE_MOBILE_CLIENT__ ===
		true
	);
}
