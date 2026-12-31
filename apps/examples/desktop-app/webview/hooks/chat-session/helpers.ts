import {
	createSessionId,
	type GeneratedMedia,
	isGeneratedMedia,
	type ProviderAuthInfo,
} from "@cline/shared/browser";
import type {
	ChatMessage,
	ChatSessionConfig,
	ChatSessionStatus,
} from "@/lib/chat-schema";
import { isGitHubRepositoryUrl } from "@/lib/cloud-repositories";
import { normalizeProviderId } from "@/lib/provider-id";
import type { SessionHistoryStatus } from "@/lib/session-history";
import { OAUTH_MANAGED_PROVIDERS } from "./constants";

type RpcMessageLike = {
	metadata?: { displayOnly?: boolean };
	role?: string;
	content?: unknown;
};

export function makeId(prefix: string): string {
	return createSessionId(`${prefix}_`);
}

function stringifyRpcMessageContent(content: unknown): string {
	if (typeof content === "string") {
		return content;
	}
	if (Array.isArray(content)) {
		const parts: string[] = [];
		for (const block of content) {
			if (typeof block === "string") {
				if (block.trim()) {
					parts.push(block);
				}
				continue;
			}
			if (!block || typeof block !== "object") {
				continue;
			}
			const obj = block as Record<string, unknown>;
			const text = obj.text;
			if (typeof text === "string" && text.trim()) {
				parts.push(text);
			}
		}
		return parts.join("\n");
	}
	if (content && typeof content === "object") {
		const obj = content as Record<string, unknown>;
		const text = obj.text;
		if (typeof text === "string") {
			return text;
		}
	}
	return "";
}

export function extractAssistantTextFromRpcMessages(messages: unknown): string {
	return extractAssistantTurnDataFromRpcMessages(messages).text;
}

export function extractAssistantTurnDataFromRpcMessages(messages: unknown): {
	text: string;
	reasoning: string;
	reasoningRedacted: boolean;
	images: Array<{ data: string; mediaType: string }>;
	media: GeneratedMedia[];
} {
	if (!Array.isArray(messages)) {
		return {
			text: "",
			reasoning: "",
			reasoningRedacted: false,
			images: [],
			media: [],
		};
	}
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const message = messages[i] as RpcMessageLike;
		if (
			message?.role !== "assistant" ||
			message.metadata?.displayOnly === true
		) {
			continue;
		}
		const reasoningParts: string[] = [];
		const images: Array<{ data: string; mediaType: string }> = [];
		const media: GeneratedMedia[] = [];
		let reasoningRedacted = false;
		if (Array.isArray(message.content)) {
			for (const block of message.content) {
				if (!block || typeof block !== "object") {
					continue;
				}
				const obj = block as Record<string, unknown>;
				if (obj.type === "thinking") {
					const thinking =
						typeof obj.thinking === "string" ? obj.thinking.trim() : "";
					if (thinking) {
						reasoningParts.push(thinking);
					}
					continue;
				}
				if (obj.type === "redacted_thinking") {
					reasoningRedacted = true;
					continue;
				}
				if (
					obj.type === "image" &&
					typeof obj.data === "string" &&
					typeof obj.mediaType === "string"
				) {
					images.push({ data: obj.data, mediaType: obj.mediaType });
					continue;
				}
				if (obj.type === "media" && isGeneratedMedia(obj.media)) {
					media.push(obj.media);
				}
			}
		}
		return {
			text: stringifyRpcMessageContent(message.content).trim(),
			reasoning: reasoningParts.join("\n").trim(),
			reasoningRedacted,
			images,
			media,
		};
	}
	return {
		text: "",
		reasoning: "",
		reasoningRedacted: false,
		images: [],
		media: [],
	};
}

export function buildToolPayloadString(options: {
	toolName: string;
	input: unknown;
	output: unknown;
	error?: string;
}): string {
	const { toolName, input, output, error } = options;
	return JSON.stringify({
		toolName,
		input,
		result: error ? error : output,
		isError: Boolean(error),
	});
}

export function normalizeRuntimeConfig(
	config: ChatSessionConfig,
): ChatSessionConfig {
	const normalizedWorkspaceRoot = config.workspaceRoot.trim();
	const normalizedCwd = (config.cwd?.trim() || normalizedWorkspaceRoot).trim();
	const executionTarget = config.executionTarget ?? "local";
	const repoUrl = config.repoUrl?.trim();
	const branch = config.branch?.trim();
	const thinking = config.reasoningEffort ? true : config.thinking;
	return {
		...config,
		executionTarget,
		repoUrl: executionTarget === "cloud" ? repoUrl : undefined,
		branch: executionTarget === "cloud" ? branch || undefined : undefined,
		workspaceRoot: normalizedWorkspaceRoot,
		cwd: normalizedCwd || normalizedWorkspaceRoot,
		thinking,
		reasoningEffort: thinking === false ? undefined : config.reasoningEffort,
	};
}

/** Maps cloud runtime statuses to chat UI statuses without guessing unknowns. */
export function mapCloudRuntimeStatus(
	status: string | undefined,
): ChatSessionStatus | null {
	switch (status) {
		case "provisioning":
			return "starting";
		case "failed":
		case "error":
			return "failed";
		case "aborted":
		case "cancelled":
			return "cancelled";
		case "running":
		case "pending":
			return "running";
		case "idle":
		case "ready":
		case "active":
			return "idle";
		case "completed":
		case "expired":
			return "completed";
		default:
			return null;
	}
}

function matchingProviderAuth(
	providerId: string,
	auth: ProviderAuthInfo | undefined,
): ProviderAuthInfo | undefined {
	return auth &&
		normalizeProviderId(auth.providerId) === normalizeProviderId(providerId)
		? auth
		: undefined;
}

export function resolveCredentialError(
	config: ChatSessionConfig,
	options?: { hasActiveSession?: boolean },
): string | null {
	if (config.executionTarget === "cloud") {
		if (config.provider.trim().toLowerCase() !== "cline") {
			return "Cloud sessions require the Cline provider.";
		}
		// Sends into an existing cloud session need no repo URL — the sandbox
		// was already provisioned with one.
		if (options?.hasActiveSession) {
			return null;
		}
		const repoUrl = config.repoUrl?.trim() ?? "";
		if (!repoUrl) {
			return "Select a GitHub repository before starting a cloud session.";
		}
		// The picker validates as-you-type, but config accepts any keystroke —
		// re-validate here so a half-typed URL can't reach the create call.
		if (!isGitHubRepositoryUrl(repoUrl)) {
			return "Enter a valid HTTPS GitHub repository URL (https://github.com/owner/repo).";
		}
		return null;
	}
	const providerId = config.provider.trim().toLowerCase();
	if (!providerId) {
		return "Provider is required before starting a chat session.";
	}
	if (OAUTH_MANAGED_PROVIDERS.has(providerId)) {
		return null;
	}
	// OAuth and local-auth providers (Claude Code, Codex CLI) keep their
	// credentials outside the webview config and never read an API key.
	const auth = matchingProviderAuth(config.provider, config.providerAuth);
	// Missing or stale catalog facts mean auth is unknown. Let the host
	// validate credentials instead of assuming this provider uses an API key.
	if (!auth) return null;
	const capabilities = auth.capabilities;
	if (capabilities?.includes("oauth") || capabilities?.includes("local-auth")) {
		return null;
	}
	// Local inference servers and cloud-credential providers declare the key
	// optional in their provider metadata; the endpoint's own auth error is
	// authoritative for them.
	if (auth.apiKeyOptional) {
		return null;
	}
	if (config.apiKey.trim().length > 0) {
		return null;
	}
	return `Missing API key for provider "${config.provider}". Add credentials in Settings, or switch providers.`;
}

/**
 * Where to send the user after a credential-looking turn failure. Local-auth
 * providers (Claude Code, Codex CLI, OpenCode) borrow their login from a CLI
 * on this machine, so Settings → Providers has nothing to fix — e.g. Claude
 * Code's "OAuth session expired and could not be refreshed" needs a fresh
 * sign-in in the `claude` CLI itself.
 */
export function resolveCredentialFailureHint(
	providerId: string,
	auth?: ProviderAuthInfo,
): string {
	const providerAuth = matchingProviderAuth(providerId, auth);
	const cli = providerAuth?.localCli;
	if (cli) {
		return `Sign in again with the \`${cli.command}\` CLI in a terminal, then try again.`;
	}
	if (normalizeProviderId(providerId) === "cline") {
		return "Sign in to Cline again in Settings → Account, then try again.";
	}
	if (!providerAuth) {
		return "Sign in again using your provider's authentication method, then try again.";
	}
	return "Check your model connection in Settings → Providers (or sign in with Cline), then try again.";
}

/**
 * Whether a failure message describes a credential problem. Deliberately
 * avoids matching a bare "token": provider failures like "maximum context
 * tokens exceeded" or rate-limit messages are not credential problems and
 * must not point users at their provider settings.
 */
export function isCredentialFailure(description: string): boolean {
	return /unauthorized|401|403|forbidden|api key|credential|authenticat|sign in|auth token|access token|invalid token|expired token|token expired|session expired|not logged in|\/login/i.test(
		description,
	);
}

/**
 * The in-app action that fixes a credential failure for `providerId`, or null
 * when there is none to offer (local-auth providers are fixed in their CLI).
 * Cline goes to the Account page: Settings → Providers keeps reporting a
 * stale OAuth token as "signed in", while the Account page verifies it against
 * the API and offers to sign in again.
 */
export function resolveCredentialFailureAction(
	providerId: string,
	auth?: ProviderAuthInfo,
): { label: string; target: "account" | "models" } | null {
	if (normalizeProviderId(providerId) === "cline") {
		return { label: "Sign in to Cline", target: "account" };
	}
	const providerAuth = matchingProviderAuth(providerId, auth);
	if (!providerAuth || providerAuth.localCli) {
		return null;
	}
	return { label: "Open API providers", target: "models" };
}

/** Keep auth facts for error rendering even when there is no in-app fix action. */
export function credentialFailureMeta(
	providerId: string,
	auth?: ProviderAuthInfo,
): ChatMessage["meta"] | undefined {
	return {
		reason: "credentials",
		providerId,
		providerAuth: matchingProviderAuth(providerId, auth),
	};
}

function mapHistoryStatusToChatStatus(
	status: SessionHistoryStatus,
): ChatSessionStatus {
	switch (status) {
		case "running":
			return "running";
		case "completed":
			return "completed";
		case "failed":
			return "failed";
		case "cancelled":
			return "cancelled";
		default:
			return "idle";
	}
}

export function inferHydratedChatStatus(
	fallback: SessionHistoryStatus,
	_messages: ChatMessage[],
): ChatSessionStatus {
	// A "running" record is the shared truth: the hub keeps it current while a
	// run is in flight, whichever client started it, and dead hosts are
	// reconciled to "failed" by pid liveness. Transcript shape must not
	// downgrade it — a mid-run snapshot commonly ends on assistant narration,
	// and reading that as "completed" hid the working indicator and the Stop
	// button from every client that had not started the turn (a session opened
	// on the desktop while a paired phone was driving it, or a browser that
	// was reloaded mid-run, could not be stopped at all).
	if (fallback === "running") {
		return "running";
	}
	if (fallback === "failed") {
		return "failed";
	}
	if (fallback === "cancelled") {
		return "cancelled";
	}
	return mapHistoryStatusToChatStatus(fallback);
}

/**
 * The session record's status mapped verbatim — no transcript inference. The
 * record is maintained by the executing host (whichever client drives it), so
 * it is the authority for the stale-stream poll and for hydration alike.
 */
export function mapSessionRecordStatus(
	status: SessionHistoryStatus,
): ChatSessionStatus {
	return mapHistoryStatusToChatStatus(status);
}
