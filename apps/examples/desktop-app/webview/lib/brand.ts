/**
 * Fork branding for user-visible copy.
 *
 * The upstream UI hard-codes the "Cline" name in ~500 places. Instead of
 * rewriting every component (and fighting upstream merges), rendered text and
 * translatable attributes are passed through `rebrandText` by the DOM
 * translation pass. Identifiers, CLI commands and file names are lowercase
 * (`cline-cli`, `cline doctor fix`, `cline_mcp_settings.json`) and therefore
 * never match; links and the Apache-2.0 copyright attribution are protected
 * explicitly.
 */
export const APP_NAME = "Decline";

const UPSTREAM_NAME = "Cline";
const PLACEHOLDER = "\u0000";

/** Links to the upstream project must keep working as links. */
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s"'`<>]+/gi;
/** Attribution the Apache-2.0 license requires keeping verbatim. */
const LEGAL_ATTRIBUTION = /\bCline Bot Inc\.?/g;

/**
 * Rebrands one string for display: whole-word "Cline" and the "ClinePass"
 * product name become "Decline"/"DeclinePass". Idempotent, so re-running the
 * pass over already-rebranded text is a no-op.
 */
export function rebrandText(text: string): string {
	if (!text.includes(UPSTREAM_NAME)) {
		return text;
	}
	// Swap protected spans out for a sentinel so the word pass cannot touch
	// them, then put them back untouched.
	let out = text.replace(URL_PATTERN, (match) =>
		match.replaceAll(UPSTREAM_NAME, PLACEHOLDER),
	);
	out = out.replace(LEGAL_ATTRIBUTION, (match) =>
		match.replaceAll(UPSTREAM_NAME, PLACEHOLDER),
	);
	out = out.replace(/\bClinePass\b/g, "DeclinePass");
	out = out.replace(/\bCline\b/g, APP_NAME);
	return out.replaceAll(PLACEHOLDER, UPSTREAM_NAME);
}

/**
 * Formats a version for display. The prerelease/build separator reads as an
 * underscore in this fork's public label: `0.0.1+pre` → `0.0.1_pre` (the
 * `+pre` form is used because rpm rejects `-` in its Version field).
 */
export function displayVersion(version: string): string {
	return version.replace(/^(\d+\.\d+\.\d+)[-+]/, "$1_");
}
