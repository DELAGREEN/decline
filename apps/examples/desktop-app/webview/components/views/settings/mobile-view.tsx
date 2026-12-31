"use client";

import { Switch } from "@cline/ui";
import { Copy, RefreshCw, Smartphone } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { desktopClient } from "@/lib/desktop-client";
import { t } from "@/lib/i18n";
import {
	type MobileAccessInfo,
	needsRestartForLan,
	pairingLinks,
	primaryPairingUrl,
} from "@/lib/mobile-access";
import qrcode from "@/lib/vendor/qrcode-generator";
import { PageFrame, PageHeader } from "../page-layout";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** QR code (SVG) for the pairing link, scannable with the phone camera. */
function PairingQr({ url }: { url: string }) {
	const markup = useMemo(() => {
		try {
			const qr = qrcode(0, "M");
			qr.addData(url);
			qr.make();
			return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
		} catch {
			return "";
		}
	}, [url]);
	if (!markup) return null;
	return (
		<div className="mt-3 flex flex-col gap-2">
			<div
				aria-label={t("Pairing QR code")}
				className="w-44 max-w-full rounded-lg border bg-white p-2 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
				// biome-ignore lint/security/noDangerouslySetInnerHtml: markup comes from the local QR encoder for our own pairing URL
				dangerouslySetInnerHTML={{ __html: markup }}
				role="img"
			/>
			<p className="text-xs text-muted-foreground">
				{t("Scan this code with the phone camera.")}
			</p>
		</div>
	);
}

function CopyButton({ url }: { url: string }) {
	const [copied, setCopied] = useState(false);
	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(url);
			setCopied(true);
			setTimeout(() => setCopied(false), 2000);
		} catch {
			// Clipboard access can be denied; the link is visible above anyway.
		}
	}, [url]);
	return (
		<Button
			onClick={() => void copy()}
			size="sm"
			type="button"
			variant="outline"
		>
			<Copy className="size-3.5" />
			{copied ? t("Copied") : t("Copy link")}
		</Button>
	);
}

export function MobileAccessContent() {
	const [info, setInfo] = useState<MobileAccessInfo | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(async () => {
		try {
			setInfo(
				await desktopClient.invoke<MobileAccessInfo>("get_mobile_access", {}),
			);
			setError(null);
		} catch (loadError) {
			setError(errorMessage(loadError));
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const update = useCallback(
		async (patch: {
			enabled?: boolean;
			regenerate_token?: boolean;
			tls?: boolean;
		}) => {
			setBusy(true);
			try {
				setInfo(
					await desktopClient.invoke<MobileAccessInfo>(
						"set_mobile_access",
						patch,
					),
				);
				setError(null);
			} catch (updateError) {
				setError(errorMessage(updateError));
			} finally {
				setBusy(false);
			}
		},
		[],
	);

	const restart = useCallback(async () => {
		try {
			await desktopClient.invoke("relaunch_app");
		} catch {
			window.location.reload();
		}
	}, []);

	const links = info ? pairingLinks(info) : [];
	const primary = info ? primaryPairingUrl(info) : "";

	return (
		<PageFrame>
			<PageHeader
				description={t(
					"Open Decline from a phone or tablet on the same network. The agent keeps working on this computer.",
				)}
				icon={Smartphone}
				title={t("Mobile access")}
			/>
			<section className="max-w-2xl">
				<div className="flex items-start justify-between gap-5 border-y py-4">
					<div className="flex flex-col gap-1">
						<p className="text-base font-semibold text-foreground">
							{t("Allow paired devices on the local network")}
						</p>
						<p className="text-sm text-muted-foreground">
							{t("Only devices that open the pairing link below can connect.")}
						</p>
					</div>
					<Switch
						aria-label={t("Allow paired devices on the local network")}
						checked={info?.enabled === true}
						disabled={busy || !info}
						onCheckedChange={(checked) => void update({ enabled: checked })}
					/>
				</div>

				{info?.enabled ? (
					<>
						<div className="flex items-start justify-between gap-5 border-b py-4">
							<div className="flex flex-col gap-1">
								<p className="text-base font-semibold text-foreground">
									{t("Serve over HTTPS")}
								</p>
								<p className="text-sm text-muted-foreground">
									{t(
										"Encrypts the connection with a certificate made on this computer. Browsers then treat the page as secure: notifications, clipboard and installing it as an app work.",
									)}
								</p>
							</div>
							<Switch
								aria-label={t("Serve over HTTPS")}
								checked={info.tls === true}
								disabled={busy || !info}
								onCheckedChange={(checked) => void update({ tls: checked })}
							/>
						</div>
						{info.tls ? (
							<div className="border-b py-4">
								<p className="text-sm text-muted-foreground">
									{t(
										"The phone has to trust the local Decline certificate once. Open the link below and install the downloaded file (Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate).",
									)}
								</p>
								{info.caCertificateUrl ? (
									<div className="mt-2 flex items-center gap-2 rounded-md border px-3 py-2">
										<code className="min-w-0 flex-1 break-all font-mono text-xs">
											{info.caCertificateUrl}
										</code>
										<CopyButton url={info.caCertificateUrl} />
									</div>
								) : null}
							</div>
						) : null}
						<div className="border-b py-4">
							<p className="text-sm font-medium text-foreground">
								{t("Pairing link")}
							</p>
							{links.length > 0 ? (
								<ul className="mt-2 flex flex-col gap-2">
									{links.map((url) => (
										<li
											className="flex flex-col gap-2 rounded-md border px-3 py-2 sm:flex-row sm:items-center"
											key={url}
										>
											<code className="min-w-0 flex-1 break-all font-mono text-xs">
												{url}
											</code>
											<div className="flex shrink-0 items-center gap-2">
												<CopyButton url={url} />
												{url === primary ? (
													<span className="text-xs text-muted-foreground">
														{t("recommended")}
													</span>
												) : null}
											</div>
										</li>
									))}
								</ul>
							) : (
								<p className="mt-2 text-sm text-muted-foreground">
									{t("No pairing token yet.")}
								</p>
							)}
							{/* A QR with the loopback link is useless on a phone: it only
						    decodes to a working link once the sidecar listens on the
						    LAN (i.e. after the restart below). */}
							{primary && !needsRestartForLan(info) ? (
								<PairingQr url={primary} />
							) : null}
							<div className="mt-3 flex flex-wrap items-center gap-2">
								<Button
									disabled={busy || !info}
									onClick={() => void update({ regenerate_token: true })}
									size="sm"
									type="button"
									variant="secondary"
								>
									<RefreshCw className="size-3.5" />
									{t("New pairing token")}
								</Button>
								<span className="text-xs text-muted-foreground">
									{t("Paired devices will have to open the new link.")}
								</span>
							</div>
						</div>
					</>
				) : null}

				{info && needsRestartForLan(info) ? (
					<div className="mt-4 rounded-lg border px-4 py-3">
						<p className="text-sm text-foreground">
							{t(
								"The LAN listener is not active yet. Restart Decline to expose it on the local network.",
							)}
						</p>
						<p className="mt-1 text-sm text-muted-foreground">
							{t("The QR code appears once the link works from a phone.")}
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

				{info?.enabled && !info.webUiAvailable ? (
					<p className="mt-4 text-sm text-destructive" role="alert">
						{t(
							"The web interface bundle is missing on this install, so the page cannot be served yet.",
						)}
					</p>
				) : null}

				<p className="mt-4 text-xs text-muted-foreground">
					{t(
						"Anyone who opens a pairing link can control Decline (including running tools) while the app is running. Enable this only on networks you trust.",
					)}
				</p>

				{error ? (
					<p className="mt-3 text-sm text-destructive" role="alert">
						{error}
					</p>
				) : null}
			</section>
		</PageFrame>
	);
}
