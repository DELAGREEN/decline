import { execFileSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * Local TLS material for the LAN mobile web client.
 *
 * The sidecar serves the built web UI to a paired phone. Plain `http://` on
 * the LAN is not a secure context (no browser notifications, no service
 * worker / PWA install, no clipboard), so the mobile listener can optionally
 * run HTTPS instead.
 *
 * Certificates are self-signed with a local CA kept in the profile
 * (`<data dir>/settings/mobile-tls/`):
 *   ca.crt / ca.key           — "Decline Local CA" (installed on the phone once)
 *   server.crt / server.key   — leaf for localhost + every LAN address
 *   san.txt                   — SAN list the leaf was issued for
 *
 * The leaf is reissued whenever the machine's LAN addresses change (a new
 * DHCP lease would otherwise be a certificate-name mismatch); the CA stays
 * stable so the phone does not have to install a new certificate.
 *
 * `openssl` does the crypto: it is present on every Fedora/RHEL desktop and
 * on the other Linux targets Decline packages for.
 */

export const MOBILE_TLS_DIR_NAME = "mobile-tls";

export type MobileTlsMaterial = {
	dir: string;
	caCertPath: string;
	caKeyPath: string;
	serverCertPath: string;
	serverKeyPath: string;
	caPem: string;
	serverCertPem: string;
	serverKeyPem: string;
	/** SAN entries the leaf covers, e.g. `DNS:localhost`, `IP:192.168.1.5`. */
	sans: string[];
};

export function mobileTlsDir(): string {
	return join(resolveClineDataDir(), "settings", MOBILE_TLS_DIR_NAME);
}

export function mobileTlsPaths(dir = mobileTlsDir()) {
	return {
		dir,
		caCert: join(dir, "ca.crt"),
		caKey: join(dir, "ca.key"),
		serverCert: join(dir, "server.crt"),
		serverKey: join(dir, "server.key"),
		sanList: join(dir, "san.txt"),
	};
}

function lanAddresses(): string[] {
	const addresses: string[] = [];
	const interfaces = networkInterfaces();
	for (const entries of Object.values(interfaces)) {
		for (const entry of entries ?? []) {
			if (entry.family === "IPv4" && !entry.internal) {
				addresses.push(entry.address);
			}
		}
	}
	return addresses;
}

/** SAN list for this machine right now: loopback, hostname and every LAN IP. */
export function mobileTlsSubjectAltNames(
	addresses: string[] = lanAddresses(),
	machineName: string = hostname(),
): string[] {
	const names = new Set<string>(["DNS:localhost", "IP:127.0.0.1"]);
	const trimmedName = machineName.trim();
	if (trimmedName && /^[A-Za-z0-9.-]+$/.test(trimmedName)) {
		names.add(`DNS:${trimmedName}`);
	}
	for (const address of addresses) {
		if (/^\d+\.\d+\.\d+\.\d+$/.test(address) || address.includes(":")) {
			names.add(`IP:${address}`);
		}
	}
	return [...names];
}

function runOpenSsl(args: string[], cwd: string): void {
	try {
		execFileSync("openssl", args, { cwd, stdio: "ignore" });
	} catch (error) {
		const detail =
			error instanceof Error && "code" in error && error.code === "ENOENT"
				? "openssl was not found on this system"
				: error instanceof Error
					? error.message
					: String(error);
		throw new Error(`Could not create the HTTPS certificate: ${detail}`);
	}
}

function createCa(paths: ReturnType<typeof mobileTlsPaths>): void {
	runOpenSsl(
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-sha256",
			"-nodes",
			"-days",
			"3650",
			"-keyout",
			paths.caKey,
			"-out",
			paths.caCert,
			"-subj",
			"/CN=Decline Local CA/O=Decline",
			"-addext",
			"basicConstraints=critical,CA:TRUE,pathlen:0",
			"-addext",
			"keyUsage=critical,keyCertSign,cRLSign",
		],
		paths.dir,
	);
	chmodSync(paths.caKey, 0o600);
}

function createLeaf(
	paths: ReturnType<typeof mobileTlsPaths>,
	sans: string[],
): void {
	const csr = join(paths.dir, "server.csr");
	const ext = join(paths.dir, "server.ext.cnf");
	const serial = join(paths.dir, "ca.srl");
	try {
		runOpenSsl(
			[
				"req",
				"-newkey",
				"rsa:2048",
				"-sha256",
				"-nodes",
				"-keyout",
				paths.serverKey,
				"-out",
				csr,
				"-subj",
				"/CN=Decline",
			],
			paths.dir,
		);
		writeFileSync(
			ext,
			[
				`subjectAltName=${sans.join(",")}`,
				"basicConstraints=CA:FALSE",
				"keyUsage=digitalSignature,keyEncipherment",
				"extendedKeyUsage=serverAuth",
				"",
			].join("\n"),
			"utf8",
		);
		runOpenSsl(
			[
				"x509",
				"-req",
				"-in",
				csr,
				"-CA",
				paths.caCert,
				"-CAkey",
				paths.caKey,
				"-CAcreateserial",
				"-out",
				paths.serverCert,
				"-days",
				"825",
				"-sha256",
				"-extfile",
				ext,
			],
			paths.dir,
		);
		chmodSync(paths.serverKey, 0o600);
		writeFileSync(paths.sanList, `${sans.join("\n")}\n`, "utf8");
	} finally {
		for (const temp of [csr, ext, serial]) {
			try {
				rmSync(temp, { force: true });
			} catch {
				// best effort cleanup
			}
		}
	}
}

/**
 * Ensures the CA exists and the leaf covers the machine's current addresses.
 * Returns the PEM material for `Bun.serve({ tls })` and the CA for download.
 */
export function ensureMobileTlsMaterial(
	addresses?: string[],
	machineName?: string,
): MobileTlsMaterial {
	const paths = mobileTlsPaths();
	mkdirSync(paths.dir, { recursive: true });
	if (!existsSync(paths.caCert) || !existsSync(paths.caKey)) {
		createCa(paths);
	}
	const sans = mobileTlsSubjectAltNames(addresses, machineName);
	const currentSans = existsSync(paths.sanList)
		? readFileSync(paths.sanList, "utf8").trim().split("\n").filter(Boolean)
		: [];
	const leafValid =
		existsSync(paths.serverCert) &&
		existsSync(paths.serverKey) &&
		currentSans.length === sans.length &&
		currentSans.every((value, index) => value === sans[index]);
	if (!leafValid) {
		createLeaf(paths, sans);
	}
	return {
		dir: paths.dir,
		caCertPath: paths.caCert,
		caKeyPath: paths.caKey,
		serverCertPath: paths.serverCert,
		serverKeyPath: paths.serverKey,
		caPem: readFileSync(paths.caCert, "utf8"),
		serverCertPem: readFileSync(paths.serverCert, "utf8"),
		serverKeyPem: readFileSync(paths.serverKey, "utf8"),
		sans,
	};
}

/** The CA certificate PEM for installing on a phone, or null when not created yet. */
export function readMobileCaCertificatePem(): string | null {
	try {
		return readFileSync(mobileTlsPaths().caCert, "utf8");
	} catch {
		return null;
	}
}
