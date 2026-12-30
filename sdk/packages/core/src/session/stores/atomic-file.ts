import { randomUUID } from "node:crypto";
import {
	closeSync,
	fsyncSync,
	mkdirSync,
	openSync,
	renameSync,
	rmSync,
	writeSync,
} from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

async function fsyncBestEffort(path: string): Promise<void> {
	let handle: Awaited<ReturnType<typeof open>> | undefined;
	try {
		handle = await open(path, "r");
		await handle.sync();
	} catch {
		// Directory fsync is not available on all platforms/filesystems.
	} finally {
		if (handle !== undefined) {
			try {
				await handle.close();
			} catch {
				// Best-effort durability only.
			}
		}
	}
}

export async function writeFileAtomic(
	path: string,
	contents: string,
): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
	let handle: Awaited<ReturnType<typeof open>> | undefined;
	try {
		handle = await open(tempPath, "wx");
		await handle.writeFile(contents, "utf8");
		await handle.sync();
		await handle.close();
		handle = undefined;
		await rename(tempPath, path);
		await fsyncBestEffort(dirname(path));
	} catch (error) {
		if (handle !== undefined) {
			try {
				await handle.close();
			} catch {
				// Preserve the original write error.
			}
		}
		try {
			await rm(tempPath, { force: true });
		} catch {
			// Preserve the original write error.
		}
		throw error;
	}
}

function fsyncBestEffortSync(path: string): void {
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		fsyncSync(fd);
	} catch {
		// Directory fsync is not available on all platforms/filesystems.
	} finally {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {
				// Best-effort durability only.
			}
		}
	}
}

/**
 * Synchronous counterpart of {@link writeFileAtomic} for the synchronous
 * session persistence paths (manifest and transcript writes).
 *
 * A crash (hard reset, power loss) during a plain `writeFileSync` leaves the
 * target truncated: the file exists but holds zero or partial bytes, and the
 * JSON reader treats an unparsable transcript as an empty one. Writing to a
 * sibling temp file, fsyncing it and renaming it into place keeps the target
 * at either the previous complete version or the new one.
 */
export function writeFileAtomicSync(path: string, contents: string): void {
	mkdirSync(dirname(path), { recursive: true });
	const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
	let fd: number | undefined;
	try {
		fd = openSync(tempPath, "wx");
		const buffer = Buffer.from(contents, "utf8");
		let written = 0;
		while (written < buffer.length) {
			written += writeSync(fd, buffer, written, buffer.length - written);
		}
		fsyncSync(fd);
		closeSync(fd);
		fd = undefined;
		renameSync(tempPath, path);
		fsyncBestEffortSync(dirname(path));
	} catch (error) {
		if (fd !== undefined) {
			try {
				closeSync(fd);
			} catch {
				// Preserve the original write error.
			}
		}
		try {
			rmSync(tempPath, { force: true });
		} catch {
			// Preserve the original write error.
		}
		throw error;
	}
}
