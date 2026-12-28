import type { ProcessContext } from "@/hooks/chat-session/types";
import { productNameForVersion, STABLE_PRODUCT_NAME } from "@/lib/app-channel";
import { rebrandText } from "@/lib/brand";
import { desktopClient, isTauriAvailable } from "@/lib/desktop-client";

export const DEFAULT_DESKTOP_WINDOW_TITLE = rebrandText(STABLE_PRODUCT_NAME);

// The native title is not part of the DOM pass, so the fork brand is applied
// here too: the window reads "Decline v0.0.1_pre", not the upstream name.
// Side-by-side channels (Decline Dev) report their product name separately
// because the shared package.json version cannot tell them apart.
export function buildDesktopWindowTitle(
	version: string | undefined,
	productName?: string,
): string {
	const trimmed = version?.trim();
	const name = productName?.trim() || productNameForVersion(trimmed);
	return trimmed ? rebrandText(`${name} v${trimmed}`) : rebrandText(name);
}

/**
 * Tauri's window title is static in tauri.conf.json; append the running app
 * version once the sidecar reports it. No-op outside the Tauri shell (e.g.
 * sidecar/web dev mode), where there is no native window to retitle.
 */
export async function syncDesktopWindowTitle(): Promise<void> {
	if (!isTauriAvailable()) {
		return;
	}
	try {
		const ctx = await desktopClient.invoke<ProcessContext>(
			"get_process_context",
		);
		if (!ctx.appVersion?.trim()) {
			return;
		}
		const { getCurrentWindow } = await import("@tauri-apps/api/window");
		await getCurrentWindow().setTitle(
			buildDesktopWindowTitle(ctx.appVersion, ctx.appName),
		);
	} catch {
		// Keep the default static title if the sidecar or window API is unavailable.
	}
}
