// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileAccessInfo } from "@/lib/mobile-access";
import { MobileAccessContent } from "./mobile-view";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

const disabled: MobileAccessInfo = {
	enabled: false,
	token: "",
	tls: false,
	tlsActive: false,
	tlsPort: 3127,
	caCertificateUrl: "",
	port: 3126,
	loopbackUrl: "",
	urls: [],
	lanExposed: false,
	webUiAvailable: true,
	webUiPresent: true,
};

const enabledLan: MobileAccessInfo = {
	enabled: true,
	token: "tok",
	tls: false,
	tlsActive: false,
	tlsPort: 3127,
	caCertificateUrl: "https://192.168.1.5:3127/ca.crt",
	port: 3126,
	loopbackUrl: "http://127.0.0.1:3126/?token=tok",
	urls: ["http://192.168.1.5:3126/?token=tok"],
	lanExposed: true,
	webUiAvailable: true,
	webUiPresent: true,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	invoke.mockReset();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

async function render() {
	await act(async () => {
		root.render(<MobileAccessContent />);
	});
	await act(async () => {
		await Promise.resolve();
	});
}

function switchElement(): HTMLElement {
	const element = container.querySelector<HTMLElement>('[role="switch"]');
	if (!element) throw new Error("switch not found");
	return element;
}

describe("MobileAccessContent", () => {
	it("shows the persisted state and enables access through the sidecar", async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === "get_mobile_access") return disabled;
			if (command === "set_mobile_access") return enabledLan;
			throw new Error(`unexpected command ${command}`);
		});

		await render();

		expect((switchElement() as HTMLInputElement).checked).toBe(false);
		expect(container.textContent).not.toContain("192.168.1.5");

		await act(async () => {
			switchElement().click();
		});

		expect(invoke).toHaveBeenCalledWith("set_mobile_access", {
			enabled: true,
		});
		expect(container.textContent).toContain(
			"http://192.168.1.5:3126/?token=tok",
		);
		expect(container.textContent).toContain("http://127.0.0.1:3126/?token=tok");
		// The sidecar rebinds the LAN listener live, so the QR code shows up
		// right after the toggle — no restart notice.
		expect(container.textContent).not.toContain("Restart Decline to expose");
		const qr = container.querySelector('[role="img"][aria-label]');
		expect(qr?.innerHTML).toContain("<svg");
	});

	it("asks for a restart while the sidecar is still bound to loopback", async () => {
		const loopbackOnly = { ...enabledLan, urls: [], lanExposed: false };
		invoke.mockResolvedValue(loopbackOnly);

		await render();

		expect(container.textContent).toContain(
			"The LAN listener is not active yet. Restart Decline to expose it on the local network.",
		);
		expect(container.textContent).toContain("http://127.0.0.1:3126/?token=tok");
		// A loopback link cannot be scanned by a phone, so the QR is held back
		// instead of encoding an unreachable address.
		expect(container.querySelector('[role="img"][aria-label]')).toBeNull();
		expect(container.textContent).toContain(
			"The QR code appears once the link works from a phone",
		);
	});

	it("regenerates the pairing token on request", async () => {
		invoke.mockImplementation(async (command: string) => {
			if (command === "get_mobile_access") return enabledLan;
			if (command === "set_mobile_access") return enabledLan;
			throw new Error(`unexpected command ${command}`);
		});

		await render();
		const button = [...container.querySelectorAll("button")].find((element) =>
			element.textContent?.includes("New pairing token"),
		);
		expect(button).toBeDefined();

		await act(async () => {
			button?.click();
		});

		expect(invoke).toHaveBeenCalledWith("set_mobile_access", {
			regenerate_token: true,
		});
	});

	it("turns on HTTPS and shows where the phone downloads the local CA certificate", async () => {
		const tlsInfo: MobileAccessInfo = {
			...enabledLan,
			tls: true,
			tlsActive: true,
			urls: ["https://192.168.1.5:3127/?token=tok"],
		};
		invoke.mockImplementation(async (command: string) => {
			if (command === "get_mobile_access") return enabledLan;
			if (command === "set_mobile_access") return tlsInfo;
			throw new Error(`unexpected command ${command}`);
		});

		await render();
		const httpsSwitch = container.querySelector<HTMLElement>(
			'[role="switch"][aria-label="Serve over HTTPS"]',
		);
		expect(httpsSwitch).not.toBeNull();

		await act(async () => {
			httpsSwitch?.click();
		});

		expect(invoke).toHaveBeenCalledWith("set_mobile_access", { tls: true });
		expect(container.textContent).toContain(
			"https://192.168.1.5:3127/?token=tok",
		);
		expect(container.textContent).toContain("https://192.168.1.5:3127/ca.crt");
	});

	it("surfaces sidecar errors", async () => {
		invoke.mockRejectedValue(new Error("sidecar offline"));

		await render();

		expect(container.textContent).toContain("sidecar offline");
	});
});
