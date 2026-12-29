import type { SessionHistoryItem } from "@/lib/session-history";
import { LOCAL_WORKSPACE_ENVIRONMENT_ID } from "@/lib/workspace-paths";

/** Sidebar session-list environment filter: which runtime's history to list. */
export const SESSION_ENVIRONMENT_FILTER_STORAGE_KEY =
	"cline.code.sidebar-environment.v1";

/** Radio value of the "All environments" filter row (the default). */
export const ALL_SESSION_ENVIRONMENTS = "__all_session_environments__";

export type SessionEnvironmentFilterOption = {
	id: string;
	label: string;
};

export function readSessionEnvironmentFilterFromWindow(): string {
	if (typeof window === "undefined") {
		return ALL_SESSION_ENVIRONMENTS;
	}
	return (
		window.localStorage
			.getItem(SESSION_ENVIRONMENT_FILTER_STORAGE_KEY)
			?.trim() || ALL_SESSION_ENVIRONMENTS
	);
}

export function writeSessionEnvironmentFilterToWindow(value: string): void {
	if (typeof window === "undefined") {
		return;
	}
	window.localStorage.setItem(
		SESSION_ENVIRONMENT_FILTER_STORAGE_KEY,
		value.trim() || ALL_SESSION_ENVIRONMENTS,
	);
}

/**
 * Environments the history filter offers: Local, every saved SSH profile and
 * every environment a listed session names (an environment whose profile is
 * gone still owns its rows).
 */
export function buildSessionEnvironmentOptions(
	profiles: readonly { id?: string; name?: string; host?: string }[],
	sessions: readonly Pick<
		SessionHistoryItem,
		"environmentId" | "remoteEnvironment"
	>[],
): SessionEnvironmentFilterOption[] {
	const options = new Map<string, string>();
	options.set(LOCAL_WORKSPACE_ENVIRONMENT_ID, "Local");
	for (const profile of profiles) {
		const id = profile.id?.trim();
		if (!id || options.has(id)) continue;
		options.set(id, profile.name?.trim() || profile.host?.trim() || id);
	}
	for (const session of sessions) {
		const id = session.environmentId?.trim();
		if (!id || options.has(id)) continue;
		const remote = session.remoteEnvironment;
		options.set(id, remote?.name?.trim() || remote?.host?.trim() || id);
	}
	return [...options.entries()].map(([id, label]) => ({ id, label }));
}
