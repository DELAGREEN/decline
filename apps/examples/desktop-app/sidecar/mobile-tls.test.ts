import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ensureMobileTlsMaterial,
	mobileTlsPaths,
	mobileTlsSubjectAltNames,
	readMobileCaCertificatePem,
} from "./mobile-tls";

describe("mobile TLS material", () => {
	let root: string;
	let previousDataDir: string | undefined;

	beforeEach(() => {
		root = mkdtempSync(path.join(os.tmpdir(), "mobile-tls-test-"));
		previousDataDir = process.env.CLINE_DATA_DIR;
		process.env.CLINE_DATA_DIR = root;
	});

	afterEach(() => {
		if (previousDataDir === undefined) {
			delete process.env.CLINE_DATA_DIR;
		} else {
			process.env.CLINE_DATA_DIR = previousDataDir;
		}
		rmSync(root, { recursive: true, force: true });
	});

	it("lists loopback, host name and LAN addresses as SANs", () => {
		const sans = mobileTlsSubjectAltNames(
			["192.168.1.5", "10.0.0.7"],
			"desktop-pc",
		);
		expect(sans).toContain("DNS:localhost");
		expect(sans).toContain("IP:127.0.0.1");
		expect(sans).toContain("DNS:desktop-pc");
		expect(sans).toContain("IP:192.168.1.5");
		expect(sans).toContain("IP:10.0.0.7");
	});

	it("creates a local CA and a leaf signed by it", () => {
		const material = ensureMobileTlsMaterial(["192.168.1.5"], "desktop-pc");

		expect(material.caPem).toContain("BEGIN CERTIFICATE");
		expect(material.serverCertPem).toContain("BEGIN CERTIFICATE");
		expect(material.serverKeyPem).toContain("PRIVATE KEY");
		expect(readMobileCaCertificatePem()).toBe(material.caPem);

		const paths = mobileTlsPaths();
		// `openssl verify` chains the leaf to the CA, and the SAN extension
		// covers the LAN address the phone will connect to.
		expect(() =>
			execFileSync(
				"openssl",
				["verify", "-CAfile", paths.caCert, paths.serverCert],
				{ stdio: "pipe" },
			),
		).not.toThrow();
		const text = execFileSync(
			"openssl",
			["x509", "-in", paths.serverCert, "-noout", "-ext", "subjectAltName"],
			{ encoding: "utf8" },
		);
		expect(text).toContain("IP Address:192.168.1.5");
		expect(text).toContain("DNS:localhost");
	});

	it("keeps the CA stable and reissues the leaf when the addresses change", () => {
		const first = ensureMobileTlsMaterial(["192.168.1.5"], "desktop-pc");
		const again = ensureMobileTlsMaterial(["192.168.1.5"], "desktop-pc");
		expect(again.caPem).toBe(first.caPem);
		expect(again.serverCertPem).toBe(first.serverCertPem);

		// A new DHCP lease must not break the phone's trust: the CA stays, the
		// leaf is reissued for the new address.
		const moved = ensureMobileTlsMaterial(["192.168.1.9"], "desktop-pc");
		expect(moved.caPem).toBe(first.caPem);
		expect(moved.serverCertPem).not.toBe(first.serverCertPem);
		expect(moved.sans).toContain("IP:192.168.1.9");
		expect(readFileSync(mobileTlsPaths().sanList, "utf8")).toContain(
			"IP:192.168.1.9",
		);
	});

	it("reports no CA before one is created", () => {
		expect(readMobileCaCertificatePem()).toBeNull();
	});
});
