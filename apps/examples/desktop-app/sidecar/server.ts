import { randomUUID, timingSafeEqual } from "node:crypto";
import { captureSdkError } from "@cline/shared";
import type { DesktopTransportRequest } from "../webview/lib/desktop-transport";
import { MAX_DESKTOP_TRANSPORT_PAYLOAD_BYTES } from "../webview/lib/voice-input-limits";
import { handleCommand } from "./commands";
import { abandonComposioConnectsForOwner } from "./composio";
import {
	cancelSidecarToolApprovalsForOwner,
	encodeSidecarEvent,
	sendEvent,
	syncSidecarApprovalReadiness,
} from "./context";
import { fetchMarketplaceCatalog } from "./marketplace";
import { cancelMcpOAuthAuthorizationsForOwner } from "./mcp-oauth";
import {
	isLanExposed,
	readMobileAccessSettings,
	resolveMobileWebConfig,
	setRuntimeLanExposed,
	setRuntimeTlsActive,
} from "./mobile-access";
import {
	ensureMobileTlsMaterial,
	readMobileCaCertificatePem,
} from "./mobile-tls";
import { createMobileWebHandler, type MobileWebOptions } from "./mobile-web";
import { cancelProviderOAuthLoginsForOwner } from "./oauth-login";
import {
	BunRuntime,
	SIDECAR_HOST,
	SIDECAR_MODE,
	SIDECAR_PORT,
	SIDECAR_TLS_PORT,
	type SidecarContext,
	type SidecarWebSocketClient,
} from "./types";

type SidecarServer = {
	port: number;
	upgrade(
		req: Request,
		options?: { data?: { canApproveTools?: boolean } },
	): boolean;
};

// Comma-separated extra origins (e.g. a dev server on a nonstandard port when
// the sidecar runs inside a container). Origin validation itself stays on.
const EXTRA_TRUSTED_ORIGINS = (process.env.CLINE_SIDECAR_TRUSTED_ORIGINS ?? "")
	.split(",")
	.map((origin) => origin.trim())
	.filter(Boolean);

const TRUSTED_BROWSER_ORIGINS = new Set([
	"tauri://localhost",
	"http://tauri.localhost",
	"https://tauri.localhost",
	"http://localhost:3125",
	"http://127.0.0.1:3125",
	...EXTRA_TRUSTED_ORIGINS,
]);

const JSON_HEADERS = {
	"content-type": "application/json",
};

const APPROVAL_TOKEN_QUERY_PARAM = "approval_token";

function hasValidApprovalToken(url: URL, expectedToken: string): boolean {
	const candidate = url.searchParams.get(APPROVAL_TOKEN_QUERY_PARAM);
	if (!candidate) return false;
	const candidateBytes = Buffer.from(candidate);
	const expectedBytes = Buffer.from(expectedToken);
	return (
		candidateBytes.length === expectedBytes.length &&
		timingSafeEqual(candidateBytes, expectedBytes)
	);
}

function readOrigin(req: Request): string | undefined {
	const origin = req.headers.get("origin")?.trim();
	return origin ? origin : undefined;
}

function readRequestHost(req: Request): string | undefined {
	const header = req.headers.get("host")?.trim();
	if (header) return header;
	try {
		return new URL(req.url).host;
	} catch {
		return undefined;
	}
}

/**
 * True when the request comes from a page this sidecar itself served (the
 * LAN/mobile web UI): the browser's Origin matches the Host it addressed.
 * Same-origin pages are our own code, so they get the same trust as the
 * bundled desktop webview, including tool approvals (guarded separately by
 * the approval token).
 */
function isSameOriginRequest(req: Request): boolean {
	const origin = readOrigin(req);
	const host = readRequestHost(req);
	if (!origin || !host) return false;
	try {
		return new URL(origin).host === host;
	} catch {
		return false;
	}
}

/**
 * Requests without an `Origin` header come from local integrations (CLI tools,
 * scripts) and are only acceptable while the sidecar is bound to loopback.
 * Once it listens on the LAN (`CLINE_SIDECAR_HOST=0.0.0.0`), an originless
 * client could be any machine on the network, so it must not be trusted.
 */
function isTrustedRequestOrigin(req: Request, allowOriginless = true): boolean {
	const origin = readOrigin(req);
	if (!origin) return allowOriginless;
	return TRUSTED_BROWSER_ORIGINS.has(origin) || isSameOriginRequest(req);
}

function corsHeaders(req: Request): Record<string, string> {
	const origin = readOrigin(req);
	return {
		"access-control-allow-headers": "accept, content-type",
		"access-control-allow-methods": "GET, POST, OPTIONS",
		...(origin && TRUSTED_BROWSER_ORIGINS.has(origin)
			? {
					"access-control-allow-origin": origin,
					vary: "Origin",
				}
			: {}),
	};
}

function jsonHeaders(req: Request): Record<string, string> {
	return {
		...JSON_HEADERS,
		...corsHeaders(req),
	};
}

// ---------------------------------------------------------------------------
// JSON response helper
// ---------------------------------------------------------------------------

function jsonResponse(
	id: string,
	ok: boolean,
	result?: unknown,
	error?: string,
): string {
	return JSON.stringify({ type: "response", id, ok, result, error });
}

function createJsonResponse(
	req: Request,
	body: unknown,
	status = 200,
): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: jsonHeaders(req),
	});
}

const EMPTY_MARKETPLACE_CATALOG = {
	version: 1,
	counts: {
		total: 0,
		plugins: 0,
		skills: 0,
		mcps: 0,
	},
	tags: [],
	entries: [],
};

type DesktopClientErrorReport = {
	operation?: unknown;
	errorMessage?: unknown;
	errorType?: unknown;
	handled?: unknown;
	command?: unknown;
	timeoutMs?: unknown;
	transportState?: unknown;
	sourceUrl?: unknown;
	lineno?: unknown;
	colno?: unknown;
	stack?: unknown;
};

// Bound for free-form attribution strings (source URLs, stack traces);
// matches ERROR_REPORT_FIELD_LIMIT in webview/lib/desktop-client.ts.
const ERROR_REPORT_FIELD_LIMIT = 500;

function captureDesktopError(
	ctx: SidecarContext,
	operation: string,
	error: unknown,
	context?: Record<string, string | number | boolean>,
	handled = true,
): void {
	captureSdkError(ctx.telemetry, {
		component: "desktop",
		operation,
		error,
		handled,
		context,
	});
}

// ---------------------------------------------------------------------------
// Bun HTTP + WebSocket server
// ---------------------------------------------------------------------------

type SidecarHttpServer = SidecarServer & {
	stop?: (closeActiveConnections?: boolean) => void;
};

export type SidecarServerHandle = {
	port: number;
	approvalToken: string;
	/** True when the listener accepts non-loopback connections right now. */
	isLanExposed: () => boolean;
	/**
	 * Rebinds the listener between loopback and the LAN without restarting the
	 * sidecar (Settings -> Mobile access). Established WebSocket connections
	 * stay open, so the desktop webview keeps its transport. Returns false when
	 * the new bind cannot be established; the previous binding is restored and
	 * the settings API keeps reporting the old state.
	 */
	setLanExposed: (exposed: boolean) => Promise<boolean>;
	/**
	 * Starts/stops the HTTPS listener the paired-device page is served from
	 * (Settings -> Mobile access -> HTTPS). The plain HTTP listener stays up:
	 * the desktop webview talks to loopback on it. Returns false when the
	 * certificate cannot be created or the port cannot be bound.
	 */
	setTlsEnabled: (enabled: boolean) => Promise<boolean>;
	/** True while the HTTPS listener is accepting connections. */
	isTlsActive: () => boolean;
};

export function startServer(
	ctx: SidecarContext,
	preferredPort: number = SIDECAR_PORT,
	onShutdown?: (reason?: string) => Promise<void>,
	approvalToken = process.env.CLINE_SIDECAR_APPROVAL_TOKEN?.trim() ||
		randomUUID(),
): SidecarServerHandle {
	if (!BunRuntime) {
		throw new Error("sidecar must be run with Bun");
	}
	// Capture the narrowed reference so the closures below see a concrete value.
	const runtime = BunRuntime;

	const wsHandler = createWebSocketHandler(ctx);
	type TlsMaterial = { cert: string; key: string };
	const bind = (
		hostname: string,
		port: number,
		lanExposed: boolean,
		tls?: TlsMaterial,
	): SidecarHttpServer =>
		runtime.serve({
			hostname,
			port,
			// `undefined` mobileWeb keeps the persisted settings/env lookup; the
			// handler itself is rebuilt on every bind so its `lanExposed` flag
			// matches the listener actually accepting connections.
			fetch: createFetchHandler(
				ctx,
				onShutdown,
				approvalToken,
				undefined,
				lanExposed,
			),
			websocket: wsHandler,
			...(tls ? { tls } : {}),
		}) as SidecarHttpServer;

	let server: SidecarHttpServer | undefined;
	let lastError: unknown;
	let boundHost = SIDECAR_HOST;
	let boundLanExposed = isLanExposed();

	// Try the preferred port first, then fall back to OS-assigned port (0).
	const candidates = [preferredPort, 0];
	for (const candidate of candidates) {
		try {
			server = bind(boundHost, candidate, boundLanExposed);
			break;
		} catch (error) {
			lastError = error;
		}
	}

	if (!server) {
		throw lastError ?? new Error("Failed to start sidecar server");
	}
	const bound = server;
	const port = bound.port;

	let rebinding: Promise<boolean> = Promise.resolve(true);
	const performRebind = async (exposed: boolean): Promise<boolean> => {
		if (exposed === boundLanExposed) return true;
		const host = exposed ? "0.0.0.0" : "127.0.0.1";
		const previous = server ?? bound;
		const previousHost = boundHost;
		const previousExposed = boundLanExposed;
		try {
			// Close only the listening socket: the desktop webview's open
			// WebSocket (and any mobile page) keeps working across the rebind.
			previous.stop?.(false);
		} catch {
			// The old listener may already be gone; the bind below reports it.
		}
		try {
			server = bind(host, port, exposed);
			boundHost = host;
			boundLanExposed = exposed;
			setRuntimeLanExposed(exposed);
			return true;
		} catch (error) {
			lastError = error;
			try {
				server = bind(previousHost, port, previousExposed);
			} catch {
				// Nothing else to try: keep the handle and let the caller report.
			}
			return false;
		}
	};

	// HTTPS listener for the paired-device page. It runs on its own port
	// beside the plain HTTP one: the desktop webview keeps its loopback
	// transport (which must not become a self-signed TLS endpoint).
	let tlsServer: SidecarHttpServer | undefined;
	let tlsActive = false;
	const startTls = (): boolean => {
		if (tlsServer) return true;
		try {
			const material = ensureMobileTlsMaterial();
			tlsServer = bind("0.0.0.0", SIDECAR_TLS_PORT, true, {
				cert: material.serverCertPem,
				key: material.serverKeyPem,
			});
			tlsActive = true;
			setRuntimeTlsActive(true);
			return true;
		} catch (error) {
			lastError = error;
			tlsActive = false;
			setRuntimeTlsActive(false);
			return false;
		}
	};
	const stopTls = (): void => {
		try {
			tlsServer?.stop?.(false);
		} catch {
			// The listener may already be gone.
		}
		tlsServer = undefined;
		tlsActive = false;
		setRuntimeTlsActive(false);
	};

	let tlsSwitching: Promise<boolean> = Promise.resolve(true);
	const performTlsSwitch = async (enabled: boolean): Promise<boolean> => {
		if (!enabled) {
			stopTls();
			return true;
		}
		return startTls();
	};

	// The launch-time state: the profile's persisted setting decides whether
	// the HTTPS listener comes up with the sidecar.
	const initialSettings = readMobileAccessSettings();
	if (initialSettings.enabled && initialSettings.tls) {
		if (!startTls()) {
			ctx.logger?.error?.("Mobile HTTPS listener failed to start", {
				error: lastError,
			});
		}
	}

	return {
		port,
		approvalToken,
		isLanExposed: () => boundLanExposed,
		setLanExposed: (exposed: boolean) => {
			rebinding = rebinding.then(
				() => performRebind(exposed),
				() => performRebind(exposed),
			);
			return rebinding;
		},
		isTlsActive: () => tlsActive,
		setTlsEnabled: (enabled: boolean) => {
			tlsSwitching = tlsSwitching.then(
				() => performTlsSwitch(enabled),
				() => performTlsSwitch(enabled),
			);
			return tlsSwitching;
		},
	};
}

export function createFetchHandler(
	ctx: SidecarContext,
	onShutdown?: (reason?: string) => Promise<void>,
	approvalToken = "",
	mobileWeb?: Omit<MobileWebOptions, "approvalToken"> | null,
	lanExposed = isLanExposed(),
) {
	// Originless clients (local CLI/scripts) are only acceptable on loopback;
	// on a LAN bind every request must carry a trusted origin, and the
	// transport additionally requires the per-instance approval token.
	const allowOriginless = !lanExposed;
	return async (req: Request, server: SidecarServer) => {
		const url = new URL(req.url);

		if (req.method === "OPTIONS") {
			if (!isTrustedRequestOrigin(req, allowOriginless)) {
				return new Response(null, { status: 403 });
			}
			return new Response(null, { status: 204, headers: corsHeaders(req) });
		}

		if (url.pathname === "/health") {
			return new Response(
				JSON.stringify({
					ok: true,
					mode: SIDECAR_MODE,
					pid: process.pid,
				}),
				{ headers: jsonHeaders(req) },
			);
		}

		// The local CA certificate the HTTPS listener is signed with: a phone
		// installs it once to trust `https://<desktop>:<tls port>`. Public
		// material (no secret, no session data), so it is served without a
		// pairing token — the device needs it before it can trust the page.
		if (
			(url.pathname === "/ca.crt" || url.pathname === "/ca.pem") &&
			(req.method === "GET" || req.method === "HEAD")
		) {
			const pem = readMobileCaCertificatePem();
			if (pem) {
				return new Response(req.method === "HEAD" ? null : pem, {
					headers: {
						"content-type": "application/x-x509-ca-cert",
						"content-disposition": 'attachment; filename="decline-ca.crt"',
						"cache-control": "no-store",
					},
				});
			}
		}

		if (url.pathname === "/transport") {
			const originTrusted = isTrustedRequestOrigin(req, allowOriginless);
			const tokenValid = hasValidApprovalToken(url, approvalToken);
			if (originTrusted && lanExposed && !tokenValid) {
				// A LAN-exposed sidecar only hands out the transport to clients
				// that know the per-instance approval token (desktop shell and
				// the paired mobile page both get it injected).
				return createJsonResponse(
					req,
					{ error: "approval token required" },
					401,
				);
			}
			if (
				originTrusted &&
				server.upgrade(req, {
					data: {
						// Originless clients remain supported for local integrations, but only
						// the browser-hosted desktop UI may receive or resolve approvals.
						canApproveTools: Boolean(readOrigin(req)) && tokenValid,
					},
				})
			) {
				return undefined;
			}
		}

		if (url.pathname === "/api/marketplace/catalog") {
			try {
				return createJsonResponse(req, await fetchMarketplaceCatalog());
			} catch (error) {
				captureDesktopError(ctx, "marketplace.catalog", error);
				return createJsonResponse(req, {
					...EMPTY_MARKETPLACE_CATALOG,
					error:
						error instanceof Error
							? error.message
							: "Failed to fetch marketplace catalog",
				});
			}
		}

		if (url.pathname === "/telemetry/error" && req.method === "POST") {
			if (!isTrustedRequestOrigin(req, allowOriginless)) {
				return createJsonResponse(req, { ok: false }, 403);
			}
			try {
				const report = (await req.json()) as DesktopClientErrorReport;
				const operation =
					typeof report.operation === "string" && report.operation.trim()
						? report.operation.trim().slice(0, 100)
						: "webview.unknown";
				const error = Object.assign(
					new Error(
						typeof report.errorMessage === "string"
							? report.errorMessage
							: "Unknown desktop webview error",
					),
					{
						name:
							typeof report.errorType === "string"
								? report.errorType.slice(0, 100)
								: "Error",
					},
				);
				const context: Record<string, string | number | boolean> = {};
				if (typeof report.command === "string") {
					context.command = report.command.slice(0, 100);
				}
				if (
					typeof report.timeoutMs === "number" &&
					Number.isFinite(report.timeoutMs)
				) {
					context.timeoutMs = report.timeoutMs;
				}
				if (typeof report.transportState === "string") {
					context.transportState = report.transportState.slice(0, 30);
				}
				if (typeof report.sourceUrl === "string" && report.sourceUrl.trim()) {
					context.sourceUrl = report.sourceUrl.slice(
						0,
						ERROR_REPORT_FIELD_LIMIT,
					);
				}
				if (
					typeof report.lineno === "number" &&
					Number.isFinite(report.lineno)
				) {
					context.lineno = report.lineno;
				}
				if (typeof report.colno === "number" && Number.isFinite(report.colno)) {
					context.colno = report.colno;
				}
				if (typeof report.stack === "string" && report.stack.trim()) {
					context.stack = report.stack.slice(0, ERROR_REPORT_FIELD_LIMIT);
				}
				captureDesktopError(
					ctx,
					operation,
					error,
					context,
					typeof report.handled === "boolean" ? report.handled : true,
				);
				return createJsonResponse(req, { ok: true }, 202);
			} catch (error) {
				captureDesktopError(ctx, "webview.error_report", error);
				return createJsonResponse(req, { ok: false }, 400);
			}
		}

		if (url.pathname === "/shutdown" && req.method === "POST") {
			if (!isTrustedRequestOrigin(req, allowOriginless)) {
				return new Response(JSON.stringify({ ok: false }), {
					status: 403,
					headers: jsonHeaders(req),
				});
			}
			queueMicrotask(() => {
				void onShutdown?.("code_sidecar_shutdown_endpoint")
					.catch((error) => {
						captureDesktopError(ctx, "sidecar.shutdown", error);
						ctx.logger?.error?.("Desktop sidecar shutdown failed", { error });
					})
					.finally(() => process.exit(0));
			});
			return new Response(JSON.stringify({ ok: true }), {
				headers: jsonHeaders(req),
			});
		}

		// LAN/mobile web UI: serves the built webview to a paired device.
		// `mobileWeb` (when given) overrides the persisted settings/env lookup;
		// `null` disables LAN serving entirely.
		if (mobileWeb !== null) {
			const config = mobileWeb ?? resolveMobileWebConfig();
			if (config) {
				const handled = await createMobileWebHandler({
					...config,
					approvalToken,
				})(req, url);
				if (handled) return handled;
			}
		}

		return new Response("Not found", { status: 404 });
	};
}

export function createWebSocketHandler(ctx: SidecarContext) {
	return {
		maxPayloadLength: MAX_DESKTOP_TRANSPORT_PAYLOAD_BYTES,
		open(ws: SidecarWebSocketClient) {
			ctx.wsClients.add(ws);
			void syncSidecarApprovalReadiness(ctx).catch(() => {});
			sendEvent(ctx, "host_ready", {
				pid: process.pid,
				mode: SIDECAR_MODE,
			});
			if (ctx.hubStartup) {
				ws.send(encodeSidecarEvent("hub_status", ctx.hubStartup.status));
			}
			// Replay a pending mismatch so webviews that connect (or reload)
			// after detection still prompt the user to update and restart.
			if (ctx.hubBuildMismatch) {
				ws.send(encodeSidecarEvent("hub_build_mismatch", ctx.hubBuildMismatch));
			}
		},
		async message(ws: SidecarWebSocketClient, raw: string) {
			let request: DesktopTransportRequest;
			try {
				request = JSON.parse(String(raw)) as DesktopTransportRequest;
			} catch {
				ws.send(
					jsonResponse(
						"",
						false,
						undefined,
						"invalid desktop transport payload",
					),
				);
				return;
			}
			try {
				const result = await handleCommand(ctx, request.command, request.args, {
					connection: ws,
				});
				ws.send(jsonResponse(request.id, true, result));
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				captureDesktopError(ctx, "command.execute", error, {
					command: request.command,
				});
				ws.send(jsonResponse(request.id, false, undefined, message));
			}
		},
		close(ws: SidecarWebSocketClient) {
			ctx.wsClients.delete(ws);
			cancelSidecarToolApprovalsForOwner(ctx, ws);
			void syncSidecarApprovalReadiness(ctx).catch(() => {});
			// Browser OAuth flows are interactive: if the connection that started
			// one goes away (webview reload, transport drop), cancel its callback
			// wait so the sidecar cannot retain an abandoned authorization attempt.
			cancelProviderOAuthLoginsForOwner(ws);
			cancelMcpOAuthAuthorizationsForOwner(ws);
			// Composio connects finish in the external browser; abandon (revoke
			// + tombstone) any this connection started so a flow completed after
			// the webview is gone cannot materialize connector tools.
			abandonComposioConnectsForOwner(ws);
		},
	};
}
