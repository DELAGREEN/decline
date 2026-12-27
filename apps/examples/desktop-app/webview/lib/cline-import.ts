/**
 * Types shared by the sidecar import command and the Import settings view.
 *
 * The side-by-side Decline install keeps its own data directory (`~/.decline`)
 * so it never contends with the official Cline install over `~/.cline` or its
 * managed Hub daemon. Settings and chat history come over as an explicit copy
 * from the original directory.
 */

import { t } from "./i18n";

/** Written to the target data dir after every successful import. */
export interface ClineImportMarker {
	sourceDir: string;
	targetDir: string;
	/** ISO timestamp of the last import. */
	importedAt: string;
	copiedFiles: number;
	skippedFiles: number;
}

export interface ClineImportStatus {
	sourceDir: string;
	targetDir: string;
	/** True when the source looks like a Cline directory with data to import. */
	sourceAvailable: boolean;
	/** True when this install already has its own settings or sessions. */
	targetHasData: boolean;
	lastImport: ClineImportMarker | null;
}

export interface ClineImportReport extends ClineImportMarker {
	/** Top-level entries that contributed at least one copied file. */
	copiedEntries: string[];
	/** Top-level entries that were absent in the source. */
	missingEntries: string[];
}

/**
 * One-line status for the Import view: makes clear whether there is anything
 * to import and when the last import happened.
 */
export function describeClineImportStatus(status: ClineImportStatus): string {
	if (!status.sourceAvailable) {
		return t("No Cline data found at {sourceDir}", {
			sourceDir: status.sourceDir,
		});
	}
	if (!status.lastImport) {
		return t("Found Cline data at {sourceDir}", {
			sourceDir: status.sourceDir,
		});
	}
	const when = status.lastImport.importedAt.replace("T", " ").slice(0, 16);
	return t("Last imported {when} UTC from {sourceDir}", {
		when,
		sourceDir: status.lastImport.sourceDir,
	});
}
