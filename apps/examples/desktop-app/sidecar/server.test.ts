import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	MAX_RECORDED_AUDIO_BASE64_BYTES,
	MAX_RECORDED_AUDIO_BYTES,
} from "../webview/lib/voice-input-limits";
import { ensureMobileTlsMaterial } from "./mobile-tls";
import { createFetchHandler, createWebSocketHandler } from "./server";
import type { SidecarContext } from "./types";

const TEST_APPROVAL_TOKEN = "test-approval-token";

function createTestServer() {
	return {
		port: 3126,
		upgrade: vi.fn(() => true),
	};
}

function createHandler(onShutdown = vi.fn()) {
	return createFetchHandler(
		{} as SidecarContext,
		onShutdown,
		TEST_APPROVAL_TOKEN,
	);
}

function createTelemetryHandler(capture = vi.fn()) {
	return {
		handler: createFetchHandler({ telemetry: { capture } } as never),
		capture,
	};
}

/**
 * Handler for a sidecar bound to the LAN (`CLINE_SIDECAR_HOST=0.0.0.0`): the
 * fifth parameter mirrors that bind so the originless local-integration
 * allowance is off.
 */
function createLanHandler(onShutdown = vi.fn()) {
	return createFetchHandler(
		{} as SidecarContext,
		onShutdown,
		TEST_APPROVAL_TOKEN,
		null,
		true,
	);
}

describe("sidecar WebSocket payload limit", () => {
	it("accepts every recording allowed by the voice input size limit", () => {
		const handler = createWebSocketHandler({} as SidecarContext);

		expect(MAX_RECORDED_AUDIO_BYTES).toBe(25 * 1024 * 1024);
		expect(handler.maxPayloadLength).toBeGreaterThan(
			MAX_RECORDED_AUDIO_BASE64_BYTES,
		);
	});
});

describe("sidecar HTTP origin checks", () => {
	it("rejects cross-origin shutdown preflight requests", async () => {
		const server = createTestServer();
		const response = await createHandler()(
			new Request("http://127.0.0.1:3126/shutdown", {
				method: "OPTIONS",
				headers: {
					origin: "https://attacker.example",
					"access-control-request-method": "POST",
				},
			}),
			server,
		);

		expect(response?.status).toBe(403);
		expect(response?.headers.get("access-control-allow-origin")).toBeNull();
	});

	it("rejects cross-origin shutdown POST requests", async () => {
		const onShutdown = vi.fn();
		const server = createTestServer();
		const response = await createHandler(onShutdown)(
			new Request("http://127.0.0.1:3126/shutdown", {
				method: "POST",
				headers: {
					origin: "https://attacker.example",
				},
			}),
			server,
		);

		expect(response?.status).toBe(403);
		expect(onShutdown).not.toHaveBeenCalled();
	});

	it("rejects cross-origin websocket upgrades", async () => {
		const server = createTestServer();
		const response = await createHandler()(
			new Request("http://127.0.0.1:3126/transport", {
				headers: {
					origin: "https://attacker.example",
				},
			}),
			server,
		);

		expect(response?.status).toBe(404);
		expect(server.upgrade).not.toHaveBeenCalled();
	});

	it("does not grant approval authority to originless local clients", async () => {
		const server = createTestServer();
		await createHandler()(
			new Request(
				`http://127.0.0.1:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
			),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: false },
		});
	});

	it("grants approval authority to the trusted desktop webview", async () => {
		const server = createTestServer();
		await createHandler()(
			new Request(
				`http://127.0.0.1:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
				{
					headers: { origin: "tauri://localhost" },
				},
			),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: true },
		});
	});

	it("allows desktop webview origins in preflight responses", async () => {
		const server = createTestServer();
		const response = await createHandler()(
			new Request("http://127.0.0.1:3126/api/marketplace/catalog", {
				method: "OPTIONS",
				headers: {
					origin: "tauri://localhost",
					"access-control-request-method": "GET",
				},
			}),
			server,
		);

		expect(response?.status).toBe(204);
		expect(response?.headers.get("access-control-allow-origin")).toBe(
			"tauri://localhost",
		);
	});

	it("does not grant approval authority to a spoofed trusted origin", async () => {
		const server = createTestServer();
		await createHandler()(
			new Request("http://127.0.0.1:3126/transport", {
				headers: { origin: "tauri://localhost" },
			}),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: false },
		});
	});

	it("trusts the same-origin web UI the sidecar serves to a LAN device", async () => {
		const server = createTestServer();
		await createHandler()(
			new Request(
				`http://192.168.1.5:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
				{ headers: { origin: "http://192.168.1.5:3126" } },
			),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: true },
		});
	});

	it("keeps rejecting a different origin on the LAN address", async () => {
		const server = createTestServer();
		await createHandler()(
			new Request(
				`http://192.168.1.5:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
				{ headers: { origin: "http://evil.example" } },
			),
			server,
		);

		expect(server.upgrade).not.toHaveBeenCalled();
	});
});

describe("LAN-exposed sidecar hardening", () => {
	it("does not trust originless clients once bound to the LAN", async () => {
		const server = createTestServer();
		const handler = createLanHandler();

		// No Origin header at all, with or without the approval token.
		const withoutToken = await handler(
			new Request("http://192.168.1.5:3126/transport"),
			server,
		);
		expect(withoutToken?.status).toBe(404);

		const withToken = await handler(
			new Request(
				`http://192.168.1.5:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
			),
			server,
		);
		expect(withToken?.status).toBe(404);
		expect(server.upgrade).not.toHaveBeenCalled();
	});

	it("requires the approval token for a same-origin LAN page", async () => {
		const server = createTestServer();
		const response = await createLanHandler()(
			new Request("http://192.168.1.5:3126/transport", {
				headers: { origin: "http://192.168.1.5:3126" },
			}),
			server,
		);

		expect(response?.status).toBe(401);
		expect(server.upgrade).not.toHaveBeenCalled();
	});

	it("still connects the paired LAN page that carries the approval token", async () => {
		const server = createTestServer();
		await createLanHandler()(
			new Request(
				`http://192.168.1.5:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
				{ headers: { origin: "http://192.168.1.5:3126" } },
			),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: true },
		});
	});

	it("keeps connecting the desktop webview (trusted origin + token) on a LAN bind", async () => {
		const server = createTestServer();
		await createLanHandler()(
			new Request(
				`http://127.0.0.1:3126/transport?approval_token=${TEST_APPROVAL_TOKEN}`,
				{ headers: { origin: "tauri://localhost" } },
			),
			server,
		);

		expect(server.upgrade).toHaveBeenCalledWith(expect.any(Request), {
			data: { canApproveTools: true },
		});
	});

	it("rejects originless state-changing endpoints on a LAN bind", async () => {
		const onShutdown = vi.fn();
		const server = createTestServer();
		const handler = createLanHandler(onShutdown);

		const shutdown = await handler(
			new Request("http://192.168.1.5:3126/shutdown", { method: "POST" }),
			server,
		);
		expect(shutdown?.status).toBe(403);

		const telemetry = await handler(
			new Request("http://192.168.1.5:3126/telemetry/error", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ operation: "webview.uncaught_error" }),
			}),
			server,
		);
		expect(telemetry?.status).toBe(403);
		expect(onShutdown).not.toHaveBeenCalled();
	});
});

describe("LAN web UI serving", () => {
	it("serves the app shell only with the pairing token", async () => {
		const webDir = mkdtempSync(path.join(os.tmpdir(), "sidecar-web-"));
		writeFileSync(
			path.join(webDir, "index.html"),
			"<html><head></head><body>app</body></html>",
		);
		try {
			const handler = createFetchHandler(
				{} as SidecarContext,
				vi.fn(),
				TEST_APPROVAL_TOKEN,
				{ webDir, token: "pair" },
			);
			const server = createTestServer();

			const denied = await handler(
				new Request("http://192.168.1.5:3126/"),
				server,
			);
			expect(denied?.status).toBe(401);

			const allowed = await handler(
				new Request("http://192.168.1.5:3126/?token=pair"),
				server,
			);
			expect(allowed?.status).toBe(200);
			expect(await allowed?.text()).toContain(
				`approval_token=${TEST_APPROVAL_TOKEN}`,
			);

			// The API keeps working alongside the static app.
			const health = await handler(
				new Request("http://192.168.1.5:3126/health"),
				server,
			);
			expect(health?.status).toBe(200);
		} finally {
			rmSync(webDir, { recursive: true, force: true });
		}
	});
});

describe("desktop error telemetry", () => {
	it("captures sanitized webview error reports with structured context", async () => {
		const server = createTestServer();
		const { handler, capture } = createTelemetryHandler();
		const response = await handler(
			new Request("http://127.0.0.1:3126/telemetry/error", {
				method: "POST",
				headers: {
					origin: "tauri://localhost",
					"content-type": "application/json",
				},
				body: JSON.stringify({
					operation: "webview.command_timeout",
					errorMessage:
						"Desktop command timed out waiting for get_process_context",
					errorType: "Error",
					command: "get_process_context",
					timeoutMs: 120_000,
					transportState: "connected",
				}),
			}),
			server,
		);

		expect(response?.status).toBe(202);
		expect(capture).toHaveBeenCalledWith({
			event: "sdk.error",
			properties: expect.objectContaining({
				component: "desktop",
				operation: "webview.command_timeout",
				error_message:
					"Desktop command timed out waiting for get_process_context",
				command: "get_process_context",
				timeoutMs: 120_000,
				transportState: "connected",
			}),
		});
	});

	it("forwards bounded source attribution for uncaught webview errors", async () => {
		const server = createTestServer();
		const { handler, capture } = createTelemetryHandler();
		const response = await handler(
			new Request("http://127.0.0.1:3126/telemetry/error", {
				method: "POST",
				headers: {
					origin: "tauri://localhost",
					"content-type": "application/json",
				},
				body: JSON.stringify({
					operation: "webview.uncaught_error",
					errorMessage: "Unexpected token '<'",
					errorType: "SyntaxError",
					handled: false,
					transportState: "connecting",
					sourceUrl: `tauri://localhost/_vercel/insights/script.js?${"q".repeat(600)}`,
					lineno: 1,
					colno: 1,
					stack: `SyntaxError: Unexpected token '<'\n${"x".repeat(600)}`,
				}),
			}),
			server,
		);

		expect(response?.status).toBe(202);
		expect(capture).toHaveBeenCalledWith({
			event: "sdk.error",
			properties: expect.objectContaining({
				component: "desktop",
				operation: "webview.uncaught_error",
				error_type: "SyntaxError",
				error_message: "Unexpected token '<'",
				handled: false,
				transportState: "connecting",
				lineno: 1,
				colno: 1,
			}),
		});
		const properties = capture.mock.calls[0]?.[0]?.properties as Record<
			string,
			unknown
		>;
		expect(properties.sourceUrl).toHaveLength(500);
		expect(
			String(properties.sourceUrl).startsWith(
				"tauri://localhost/_vercel/insights/script.js",
			),
		).toBe(true);
		expect(properties.stack).toHaveLength(500);
	});

	it("drops malformed source attribution fields", async () => {
		const server = createTestServer();
		const { handler, capture } = createTelemetryHandler();
		const response = await handler(
			new Request("http://127.0.0.1:3126/telemetry/error", {
				method: "POST",
				headers: {
					origin: "tauri://localhost",
					"content-type": "application/json",
				},
				body: JSON.stringify({
					operation: "webview.uncaught_error",
					errorMessage: "boom",
					sourceUrl: 42,
					lineno: "one",
					colno: null,
					stack: "   ",
				}),
			}),
			server,
		);

		expect(response?.status).toBe(202);
		const properties = capture.mock.calls[0]?.[0]?.properties as Record<
			string,
			unknown
		>;
		expect("sourceUrl" in properties).toBe(false);
		expect("lineno" in properties).toBe(false);
		expect("colno" in properties).toBe(false);
		expect("stack" in properties).toBe(false);
	});

	it("rejects error reports from untrusted origins", async () => {
		const server = createTestServer();
		const { handler, capture } = createTelemetryHandler();
		const response = await handler(
			new Request("http://127.0.0.1:3126/telemetry/error", {
				method: "POST",
				headers: { origin: "https://attacker.example" },
				body: JSON.stringify({ operation: "webview.uncaught_error" }),
			}),
			server,
		);

		expect(response?.status).toBe(403);
		expect(capture).not.toHaveBeenCalled();
	});
});

describe("local CA certificate download", () => {
	it("serves the CA certificate without a pairing token once it exists", async () => {
		const root = mkdtempSync(path.join(os.tmpdir(), "server-ca-test-"));
		const previousDataDir = process.env.CLINE_DATA_DIR;
		process.env.CLINE_DATA_DIR = root;
		try {
			const server = createTestServer();
			const handler = createLanHandler();

			// Nothing to serve before an HTTPS listener has created the CA.
			const before = await handler(
				new Request("http://192.168.1.5:3127/ca.crt"),
				server,
			);
			expect(before?.status).toBe(404);

			const material = ensureMobileTlsMaterial(["192.168.1.5"], "box");
			const response = await handler(
				new Request("http://192.168.1.5:3127/ca.crt"),
				server,
			);
			expect(response?.status).toBe(200);
			expect(response?.headers.get("content-type")).toBe(
				"application/x-x509-ca-cert",
			);
			expect(response?.headers.get("content-disposition")).toContain(
				"decline-ca.crt",
			);
			expect(await response?.text()).toBe(material.caPem);
		} finally {
			if (previousDataDir === undefined) {
				delete process.env.CLINE_DATA_DIR;
			} else {
				process.env.CLINE_DATA_DIR = previousDataDir;
			}
			rmSync(root, { recursive: true, force: true });
		}
	});
});
