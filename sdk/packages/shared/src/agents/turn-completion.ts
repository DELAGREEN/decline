import type { AgentFinishReason } from "./types";

/**
 * Metadata key stamped on the assistant message that closed a turn.
 *
 * The runtime records how the turn ended on the answer itself, so every client
 * (desktop webview, CLI, extension bridges) can tell a cleanly completed answer
 * from a stopped or failed one without replaying the run's events.
 */
export const TURN_COMPLETION_METADATA_KEY = "turnCompletion";

/** How a turn ended — stored under `metadata.turnCompletion`. */
export interface TurnCompletionMetadata {
	/** Same finish reason the run result carries (`completed`, `aborted`, …). */
	finishReason: AgentFinishReason;
}

/** Reads the turn-completion marker from a message's metadata, if present. */
export function readTurnCompletionMetadata(
	metadata: Record<string, unknown> | undefined,
): TurnCompletionMetadata | undefined {
	const value = metadata?.[TURN_COMPLETION_METADATA_KEY];
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return undefined;
	}
	const finishReason = (value as { finishReason?: unknown }).finishReason;
	return typeof finishReason === "string" && finishReason.trim()
		? { finishReason: finishReason.trim() as AgentFinishReason }
		: undefined;
}
