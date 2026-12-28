"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Green "Completed" card around the assistant message that closed a turn.
 *
 * The SDK runtime stamps `metadata.turnCompletion` on that message when the
 * transcript is persisted (`withLatestAssistantTurnMetadata` in @cline/core),
 * so the card follows the marker instead of re-deriving it from run events —
 * the same cue the VS Code webview draws with its `CompletionOutputRow`.
 */
export function CompletionOutputCard({
	children,
	className,
}: {
	children: ReactNode;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"rounded-lg border border-success-border/60 bg-success-surface/40 p-2 pt-1.5",
				className,
			)}
			data-testid="completion-output"
		>
			<div className="mb-1 flex items-center gap-1.5 pl-1">
				<span className="text-xs font-medium uppercase tracking-wider text-success-text/80">
					Completed
				</span>
			</div>
			{children}
		</div>
	);
}
