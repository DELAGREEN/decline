import { cpSync, rmSync } from "node:fs";
import { $ } from "bun";
import { resolveTargetTriple } from "./scripts/build-desktop-runtime";
import {
	recordWebviewInputs,
	writeDesktopThirdPartyNotices,
} from "./scripts/third-party-notices";

const main = async () => {
	await $`bun run build:runtime`;
	await $`next build`.cwd("webview");
	recordWebviewInputs();
	// The LAN web client (sidecar/mobile-web.ts) serves this same static
	// export from the desktop backend, so bundle a copy under the app's
	// resources (webview-out); main.rs points CLINE_SIDECAR_WEB_DIR at it.
	rmSync("src-tauri/webview-out", { recursive: true, force: true });
	cpSync("webview/out", "src-tauri/webview-out", { recursive: true });
	await writeDesktopThirdPartyNotices({
		targetTriple: await resolveTargetTriple(),
		allowMissingInputLists: false,
	});
};

main().catch((error: unknown) => {
	console.error(error);
	process.exitCode = 1;
});
