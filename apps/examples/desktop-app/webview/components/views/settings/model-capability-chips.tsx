"use client";

import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
	ModelCapability,
	ModelCapabilityOverride,
} from "@/lib/provider-schema";
import {
	hasCustomModelCapabilities,
	MODEL_CAPABILITY_OPTIONS,
	toggleModelCapability,
	toModelCapabilityOverride,
} from "./model-capabilities";

/**
 * Per-model capability toggles shared by the Add Provider dialog and the
 * provider settings panel.
 *
 * `capabilities` is what the model has right now; `providerCapabilities` is
 * the provider-level list it inherits from, which drives the "inherits"
 * affordance and the reset control.
 */
export function ModelCapabilityChips({
	capabilities,
	providerCapabilities,
	disabled = false,
	onChange,
}: {
	capabilities: readonly ModelCapability[];
	providerCapabilities: readonly string[] | undefined;
	disabled?: boolean;
	/** `null` drops the model's overrides and restores provider defaults. */
	onChange: (next: ModelCapabilityOverride | null) => void;
}) {
	const customized = hasCustomModelCapabilities(
		capabilities,
		providerCapabilities,
	);
	return (
		<div className="flex flex-wrap items-center gap-1">
			{MODEL_CAPABILITY_OPTIONS.map((option) => (
				<Button
					aria-pressed={capabilities.includes(option.value)}
					className="h-6 rounded-md px-2 text-[0.6875rem] font-medium"
					disabled={disabled}
					key={option.value}
					onClick={() => {
						const next = toggleModelCapability(capabilities, option.value);
						// An empty list carries no signal (registration reads it as
						// "undeclared" and falls back to provider defaults), so clearing
						// every toggle means "inherit" rather than "supports nothing".
						onChange(next.length > 0 ? toModelCapabilityOverride(next) : null);
					}}
					size="xs"
					type="button"
					variant="toolbar"
				>
					{option.label}
				</Button>
			))}
			{customized ? (
				<Button
					aria-label="Use provider defaults for this model"
					className="h-6 gap-1 rounded-md px-2 text-[0.6875rem] font-medium text-muted-foreground"
					disabled={disabled}
					onClick={() => onChange(null)}
					size="xs"
					title="Use provider defaults for this model"
					type="button"
					variant="ghost"
				>
					<RotateCcw aria-hidden="true" />
					defaults
				</Button>
			) : (
				<span className="px-1 text-[0.6875rem] text-muted-foreground/70">
					inherits provider
				</span>
			)}
		</div>
	);
}
