"use client";

import { Switch } from "@cline/ui";
import { Import, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	type ClineImportReport,
	type ClineImportStatus,
	describeClineImportStatus,
} from "@/lib/cline-import";
import { desktopClient } from "@/lib/desktop-client";
import { t } from "@/lib/i18n";

/**
 * Copies settings, provider catalogs and chat history from the official Cline
 * install (`~/.cline`) into this app's own data directory. The original
 * directory is only ever read: Decline keeps working from its own copy, which
 * is also why its managed Hub never competes with Cline's.
 */
export function ClineImportSection() {
	const [status, setStatus] = useState<ClineImportStatus | null>(null);
	const [overwrite, setOverwrite] = useState(false);
	const [busy, setBusy] = useState(false);
	const [report, setReport] = useState<ClineImportReport | null>(null);
	const [error, setError] = useState<string | null>(null);

	const loadStatus = useCallback(async () => {
		try {
			setStatus(
				await desktopClient.invoke<ClineImportStatus>(
					"cline_import_status",
					{},
				),
			);
		} catch (loadError) {
			setError(
				loadError instanceof Error ? loadError.message : String(loadError),
			);
		}
	}, []);

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	const runImport = useCallback(async () => {
		setBusy(true);
		setError(null);
		setReport(null);
		try {
			// Copying a full history can take a while; the default timeout is
			// tuned for interactive commands, not bulk file copies.
			const result = await desktopClient.invoke<ClineImportReport>(
				"import_from_cline",
				{ overwrite },
				{ timeoutMs: 300_000 },
			);
			setReport(result);
			await loadStatus();
		} catch (importError) {
			setError(
				importError instanceof Error
					? importError.message
					: String(importError),
			);
		} finally {
			setBusy(false);
		}
	}, [loadStatus, overwrite]);

	const restart = useCallback(async () => {
		try {
			await desktopClient.invoke("relaunch_app");
		} catch {
			// Plain web/dev mode has no Tauri shell to relaunch.
			window.location.reload();
		}
	}, []);

	return (
		<section
			className="mb-10 max-w-2xl"
			// This card is about the original Cline install: its copy keeps the
			// upstream brand and is translated by `t()` directly.
			data-no-translate
		>
			<div className="flex items-start justify-between gap-5 border-y py-4">
				<div className="flex flex-col gap-1">
					<p className="text-base font-semibold text-foreground">
						{t("Cline (original install)")}
					</p>
					<p className="text-sm text-muted-foreground">
						{status
							? describeClineImportStatus(status)
							: error
								? t("Status unavailable")
								: t("Checking…")}
					</p>
					<p className="text-xs text-muted-foreground">
						{status
							? t(
									"Providers, API keys, model catalogues, settings and chat history are copied into this app's own folder ({targetDir}). The original install stays untouched.",
									{ targetDir: status.targetDir },
								)
							: t(
									"Providers, API keys, model catalogues, settings and chat history are copied into this app's own folder. The original install stays untouched.",
								)}
					</p>
				</div>
				<Button
					disabled={busy || !status?.sourceAvailable}
					onClick={() => void runImport()}
					type="button"
				>
					<Import className="size-4" />
					{busy ? t("Importing…") : t("Import from Cline")}
				</Button>
			</div>
			<div className="flex items-center gap-3 border-b py-3">
				<Switch
					aria-label={t("Replace existing files")}
					checked={overwrite}
					onCheckedChange={setOverwrite}
				/>
				<span className="text-sm text-muted-foreground">
					{t("Replace files that already exist here (otherwise they are kept)")}
				</span>
			</div>
			{report ? (
				<div className="mt-4 rounded-lg border px-4 py-3">
					<p className="text-sm text-foreground">
						{t("Imported {copied} files ({skipped} skipped).", {
							copied: report.copiedFiles,
							skipped: report.skippedFiles,
						})}
					</p>
					<p className="mt-1 text-xs text-muted-foreground">
						{t(
							"Restart Decline to load the imported providers and chat history.",
						)}
					</p>
					<Button
						className="mt-3"
						onClick={() => void restart()}
						size="sm"
						type="button"
						variant="secondary"
					>
						<RefreshCw className="size-3.5" />
						{t("Restart Decline")}
					</Button>
				</div>
			) : null}
			{error ? (
				<p className="mt-3 text-sm text-destructive" role="alert">
					{error}
				</p>
			) : null}
		</section>
	);
}
