import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMobileWebHandler, MOBILE_TOKEN_COOKIE } from "./mobile-web";

const TOKEN = "pairing-token";
const APPROVAL = "approval-token";

describe("mobile web app handler", () => {
	let root: string;
	let webDir: string;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "mobile-web-test-"));
		webDir = path.join(root, "out");
		mkdirSync(path.join(webDir, "_next", "static"), { recursive: true });
		writeFileSync(
			path.join(webDir, "index.html"),
			"<html><head><title>Decline</title></head><body><div id=root></div></body></html>",
		);
		writeFileSync(path.join(webDir, "404.html"), "<html>missing</html>");
		writeFileSync(
			path.join(webDir, "_next", "static", "app.js"),
			"console.log(1)",
		);
	});

	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	function handler(overrides: Partial<{ token: string }> = {}) {
		return createMobileWebHandler({
			webDir,
			token: overrides.token ?? TOKEN,
			approvalToken: APPROVAL,
		});
	}

	it("refuses requests without a pairing token and leaks nothing", async () => {
		const response = await handler()(
			new Request("http://192.168.1.5:3126/"),
			new URL("http://192.168.1.5:3126/"),
		);

		expect(response?.status).toBe(401);
		const body = await response?.text();
		expect(body).toContain("Pair this device");
		expect(body).not.toContain("__SIDECAR_WS_ENDPOINT__");
	});

	it("refuses a wrong pairing token", async () => {
		const response = await handler()(
			new Request("http://192.168.1.5:3126/?token=nope"),
			new URL("http://192.168.1.5:3126/?token=nope"),
		);

		expect(response?.status).toBe(401);
	});

	it("serves the app shell with the transport endpoint injected", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/?token=${TOKEN}`),
		);

		expect(response?.status).toBe(200);
		expect(response?.headers.get("content-type")).toContain("text/html");
		const body = await response?.text();
		expect(body).toContain(
			`ws://192.168.1.5:3126/transport?approval_token=${APPROVAL}`,
		);
		expect(body).toContain("__DECLINE_MOBILE_CLIENT__");
		expect(response?.headers.get("set-cookie")).toContain(
			`${MOBILE_TOKEN_COOKIE}=${TOKEN}`,
		);
		expect(response?.headers.get("set-cookie")).toContain("HttpOnly");
	});

	it("accepts the pairing cookie for assets instead of the query token", async () => {
		const response = await handler()(
			new Request("http://192.168.1.5:3126/_next/static/app.js", {
				headers: { cookie: `other=1; ${MOBILE_TOKEN_COOKIE}=${TOKEN}` },
			}),
			new URL("http://192.168.1.5:3126/_next/static/app.js"),
		);

		expect(response?.status).toBe(200);
		expect(response?.headers.get("content-type")).toContain("text/javascript");
		expect(await response?.text()).toBe("console.log(1)");
	});

	it("does not inject the endpoint into static assets", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/_next/static/app.js?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/_next/static/app.js?token=${TOKEN}`),
		);

		expect(await response?.text()).toBe("console.log(1)");
	});

	it("falls back to the app shell for client-side routes", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/sessions?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/sessions?token=${TOKEN}`),
		);

		expect(response?.status).toBe(200);
		expect(await response?.text()).toContain("__SIDECAR_WS_ENDPOINT__");
	});

	it("returns the static 404 page for missing assets", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/missing.js?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/missing.js?token=${TOKEN}`),
		);

		expect(response?.status).toBe(404);
		expect(await response?.text()).toContain("missing");
	});

	it("never serves files outside the web app directory", async () => {
		writeFileSync(path.join(root, "secret.txt"), "top secret");
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/%2e%2e/secret.txt?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/%2e%2e/secret.txt?token=${TOKEN}`),
		);

		expect(response?.status).toBe(404);
		expect(await response?.text()).not.toContain("top secret");
	});

	it("leaves non-GET requests to the rest of the server", async () => {
		const response = await handler()(
			new Request("http://192.168.1.5:3126/shutdown", { method: "POST" }),
			new URL("http://192.168.1.5:3126/shutdown"),
		);

		expect(response).toBeNull();
	});

	it("injects wss:// when served behind a TLS proxy", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/?token=${TOKEN}`, {
				headers: { "x-forwarded-proto": "https" },
			}),
			new URL(`http://192.168.1.5:3126/?token=${TOKEN}`),
		);

		expect(response?.status).toBe(200);
		const body = await response?.text();
		// The endpoint is JSON-inlined into the bootstrap snippet.
		expect(body).toContain(
			`"wss://192.168.1.5:3126/transport?approval_token=${APPROVAL}"`,
		);
	});

	it("marks the pairing cookie Secure and injects wss:// on the HTTPS listener", async () => {
		const response = await handler()(
			new Request(`https://192.168.1.5:3127/?token=${TOKEN}`),
			new URL(`https://192.168.1.5:3127/?token=${TOKEN}`),
		);

		expect(response?.status).toBe(200);
		expect(response?.headers.get("set-cookie")).toContain("; Secure");
		expect(await response?.text()).toContain(
			`"wss://192.168.1.5:3127/transport?approval_token=${APPROVAL}"`,
		);
	});

	it("keeps ws:// over plain http on the LAN", async () => {
		const response = await handler()(
			new Request(`http://192.168.1.5:3126/?token=${TOKEN}`),
			new URL(`http://192.168.1.5:3126/?token=${TOKEN}`),
		);

		expect(response?.status).toBe(200);
		const body = await response?.text();
		expect(body).toContain(
			`"ws://192.168.1.5:3126/transport?approval_token=${APPROVAL}"`,
		);
	});
});
