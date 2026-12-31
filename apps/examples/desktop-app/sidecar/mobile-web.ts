import { timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

/**
 * Serves the built web UI (webview/out) to a phone/browser on the local
 * network, turning the desktop sidecar into a small web server.
 *
 * Access is gated by a pairing token: the user opens
 * `http://<desktop>:<port>/?token=<pairing token>` once, the response sets an
 * HttpOnly cookie and injects the WebSocket endpoint (with the per-instance
 * approval token) into index.html, exactly like the desktop webview gets it
 * from the Tauri shell. Without the token the server answers with a short
 * "pairing required" page instead of the app.
 *
 * Disabled unless both `CLINE_SIDECAR_WEB_DIR` and
 * `CLINE_SIDECAR_MOBILE_TOKEN` are set.
 */

export const MOBILE_TOKEN_QUERY_PARAM = "token";
export const MOBILE_TOKEN_COOKIE = "decline_mobile";
const MOBILE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".map": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".wasm": "application/wasm",
	".txt": "text/plain; charset=utf-8",
	".webmanifest": "application/manifest+json",
};

export type MobileWebOptions = {
	/** Directory containing the built static webview (webview/out). */
	webDir: string;
	/** Long-lived pairing token the user opens the page with. */
	token: string;
	/** Per-process approval token handed to the page for the transport URL. */
	approvalToken: string;
};

export type MobileWebHandler = (
	req: Request,
	url: URL,
) => Promise<Response | null>;

export function mobileTokenMatches(
	candidate: string | undefined,
	expected: string,
): boolean {
	if (!candidate) return false;
	const candidateBytes = Buffer.from(candidate);
	const expectedBytes = Buffer.from(expected);
	return (
		candidateBytes.length === expectedBytes.length &&
		timingSafeEqual(candidateBytes, expectedBytes)
	);
}

function readCookie(req: Request, name: string): string | undefined {
	const header = req.headers.get("cookie");
	if (!header) return undefined;
	for (const part of header.split(";")) {
		const separator = part.indexOf("=");
		if (separator < 0) continue;
		if (part.slice(0, separator).trim() !== name) continue;
		const value = part.slice(separator + 1).trim();
		if (!value) return undefined;
		try {
			return decodeURIComponent(value);
		} catch {
			return value;
		}
	}
	return undefined;
}

/** JSON safe to inline into a <script> element. */
function inlineJson(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, "\\u003c")
		.replace(/>/g, "\\u003e")
		.replace(/&/g, "\\u0026");
}

function pairingRequiredHtml(): string {
	return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Decline Mobile</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px}main{max-width:420px;line-height:1.5}p{color:#aaa}</style>
</head><body><main><h1>Pair this device</h1><p>Open the link with the pairing token from Decline to connect this device to your desktop.</p><p>This page is unauthenticated and does not expose any data.</p></main></body></html>`;
}

function webSocketEndpoint(
	req: Request,
	url: URL,
	approvalToken: string,
): string {
	const host = req.headers.get("host")?.trim() || url.host;
	// Behind a TLS reverse proxy (Tailscale Serve, Caddy, nginx) the browser
	// talks `https://` while the sidecar itself still sees a plain HTTP
	// request; `X-Forwarded-Proto` tells us the external scheme so the
	// injected transport uses `wss://` (a `ws://` on an https page would be
	// blocked as mixed content).
	const forwardedScheme = req.headers
		.get("x-forwarded-proto")
		?.trim()
		.toLowerCase();
	const secure =
		url.protocol === "https:" ||
		forwardedScheme === "https" ||
		forwardedScheme?.includes("https") === true;
	const endpoint = new URL(`${secure ? "wss" : "ws"}://${host}/transport`);
	endpoint.searchParams.set("approval_token", approvalToken);
	return endpoint.toString();
}

function injectBootstrap(html: string, wsEndpoint: string): string {
	const snippet = `<script>window.__SIDECAR_WS_ENDPOINT__=${inlineJson(wsEndpoint)};window.__DECLINE_MOBILE_CLIENT__=true;</script>`;
	const headEnd = html.search(/<\/head>/i);
	if (headEnd >= 0) {
		return `${html.slice(0, headEnd)}${snippet}${html.slice(headEnd)}`;
	}
	return `${snippet}${html}`;
}

async function readFileIfFile(filePath: string): Promise<Buffer | null> {
	try {
		const info = await stat(filePath);
		if (!info.isFile()) return null;
		return await readFile(filePath);
	} catch {
		return null;
	}
}

export function createMobileWebHandler(
	options: MobileWebOptions,
): MobileWebHandler {
	const root = resolve(options.webDir);

	return async (req, url) => {
		if (req.method !== "GET" && req.method !== "HEAD") return null;

		const queryToken = url.searchParams.get(MOBILE_TOKEN_QUERY_PARAM);
		const cookieToken = readCookie(req, MOBILE_TOKEN_COOKIE);
		const authorized =
			mobileTokenMatches(queryToken ?? undefined, options.token) ||
			mobileTokenMatches(cookieToken, options.token);

		if (!authorized) {
			return new Response(pairingRequiredHtml(), {
				status: 401,
				headers: {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "no-store",
				},
			});
		}

		let pathname: string;
		try {
			pathname = decodeURIComponent(url.pathname);
		} catch {
			return new Response("Bad request", { status: 400 });
		}

		const relativePath = pathname === "/" ? "/index.html" : pathname;
		const filePath = resolve(root, `.${relativePath}`);
		if (filePath !== root && !filePath.startsWith(root + sep)) {
			return new Response("Not found", { status: 404 });
		}

		let file: Buffer | null = await readFileIfFile(filePath);
		let resolvedPath = filePath;
		if (!file && !extname(relativePath)) {
			// Client-side route: fall back to the app shell.
			resolvedPath = resolve(root, "./index.html");
			file = await readFileIfFile(resolvedPath);
		}
		if (!file) {
			const notFound = await readFileIfFile(resolve(root, "./404.html"));
			if (notFound) {
				return new Response(new Uint8Array(notFound), {
					status: 404,
					headers: { "content-type": MIME_TYPES[".html"] },
				});
			}
			return new Response("Not found", { status: 404 });
		}

		const extension = extname(resolvedPath).toLowerCase();
		const contentType = MIME_TYPES[extension] ?? "application/octet-stream";
		const isHtml = extension === ".html";

		let body: BodyInit = new Uint8Array(file);
		if (isHtml) {
			const html = file.toString("utf8");
			body = new Uint8Array(
				Buffer.from(
					injectBootstrap(
						html,
						webSocketEndpoint(req, url, options.approvalToken),
					),
					"utf8",
				),
			);
		}

		const headers: Record<string, string> = {
			"content-type": contentType,
			"cache-control": isHtml
				? "no-store"
				: resolvedPath.includes(`${sep}_next${sep}static${sep}`)
					? "public, max-age=31536000, immutable"
					: "public, max-age=300",
		};
		if (isHtml && mobileTokenMatches(queryToken ?? undefined, options.token)) {
			// `Secure` on the HTTPS listener so the cookie never leaks over a
			// plain-HTTP hop; the loopback/HTTP listener keeps it plain (the
			// `adb reverse` flow is not TLS).
			const secure = url.protocol === "https:" ? "; Secure" : "";
			headers["set-cookie"] =
				`${MOBILE_TOKEN_COOKIE}=${encodeURIComponent(options.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MOBILE_COOKIE_MAX_AGE_SECONDS}${secure}`;
		}

		return new Response(req.method === "HEAD" ? null : body, {
			status: 200,
			headers,
		});
	};
}
