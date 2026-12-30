import type { Metadata, Viewport } from "next";
import { DesktopErrorTelemetry } from "@/components/desktop-error-telemetry";
import { LocaleSync } from "@/components/locale-sync";
import { NativeShell } from "@/components/native-shell";
import { Toaster } from "@/components/ui/toaster";
import { APP_FONT_SIZE_BOOTSTRAP_SCRIPT } from "@/lib/app-font-size";
import { HUB_THEME_BOOTSTRAP_SCRIPT } from "@/lib/theme";
import "./globals.css";

export const metadata: Metadata = {
	title: "Decline",
	description: "Build software with Decline.",
	// Installable as a PWA when the sidecar serves the UI to a phone
	// (Settings -> Mobile access).
	manifest: "/manifest.webmanifest",
	appleWebApp: {
		capable: true,
		title: "Decline",
		statusBarStyle: "black-translucent",
	},
	icons: {
		icon: [
			{
				url: "/32x32.png",
				media: "(prefers-color-scheme: light)",
			},
			{
				url: "/32x32.png",
				media: "(prefers-color-scheme: dark)",
			},
			{
				url: "/icon.svg",
				type: "image/svg+xml",
			},
		],
		apple: "/icon.png",
	},
};

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	// Let the app use the full screen (notches, gesture bars) when installed
	// as a standalone PWA on a phone.
	viewportFit: "cover",
	themeColor: "#0b0b0f",
};

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html
			className="dark h-full"
			data-cline-hub-theme="dark"
			lang="en"
			suppressHydrationWarning
		>
			<head>
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: static bootstrap must run before the first paint
					dangerouslySetInnerHTML={{
						__html: APP_FONT_SIZE_BOOTSTRAP_SCRIPT,
					}}
					id="cline-app-font-size-bootstrap"
				/>
				<script
					// biome-ignore lint/security/noDangerouslySetInnerHtml: static bootstrap must run before the first paint
					dangerouslySetInnerHTML={{ __html: HUB_THEME_BOOTSTRAP_SCRIPT }}
					id="cline-hub-theme-bootstrap"
				/>
			</head>
			<body className="h-full min-h-dvh font-sans antialiased">
				<DesktopErrorTelemetry />
				<NativeShell />
				<LocaleSync />
				{children}
				<Toaster />
			</body>
		</html>
	);
}
