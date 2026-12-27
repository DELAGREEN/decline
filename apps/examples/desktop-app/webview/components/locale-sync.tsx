"use client";

import { useEffect } from "react";
import { startDomTranslation } from "@/lib/dom-translate";
import { useLocale } from "@/lib/i18n";

/**
 * Keeps the document language in sync with the chosen UI locale and runs the
 * DOM pass that translates Russian copy and rebrands upstream "Cline" text to
 * "Decline" in every locale. Mounted once in the root layout; a locale change
 * reloads the window (see `setLocale`), so the pass only ever starts on a
 * fresh English-rendered document.
 */
export function LocaleSync() {
	const locale = useLocale();
	useEffect(() => {
		document.documentElement.lang = locale;
		return startDomTranslation();
	}, [locale]);
	return null;
}
