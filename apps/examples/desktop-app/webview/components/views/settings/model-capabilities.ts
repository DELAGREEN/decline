import type {
	ModelCapability,
	ModelCapabilityOverride,
} from "@/lib/provider-schema";

/**
 * Capabilities a single model can be given on its own, in display order.
 * Deliberately a subset of `ModelCapability`: `tools` is always granted to
 * language models by registration, and catalog-only flags (pricing tiers,
 * `video`, `structured_output`, …) are not user-editable per model.
 */
export const MODEL_CAPABILITY_OPTIONS = [
	{ value: "images", label: "images" },
	{ value: "files", label: "files" },
	{ value: "reasoning", label: "reasoning" },
	{ value: "streaming", label: "streaming" },
	{ value: "prompt-cache", label: "prompt cache" },
] as const satisfies readonly { value: ModelCapability; label: string }[];

const TOGGLE_CAPABILITIES: readonly ModelCapability[] =
	MODEL_CAPABILITY_OPTIONS.map((option) => option.value);

/**
 * Provider-level capabilities mapped onto the model-level ones they imply.
 * Mirrors `toModelCapabilities()` in the SDK's local-provider-registry so the
 * settings UI previews exactly what registration will apply to a model that
 * carries no override of its own.
 */
export function inheritedModelCapabilities(
	providerCapabilities: readonly string[] | undefined,
): ModelCapability[] {
	const next = new Set<ModelCapability>();
	for (const capability of providerCapabilities ?? []) {
		switch (capability) {
			case "streaming":
				next.add("streaming");
				break;
			case "tools":
				next.add("tools");
				break;
			case "reasoning":
				next.add("reasoning");
				break;
			case "prompt-cache":
				next.add("prompt-cache");
				break;
			// The provider-level chip means "can read images and files"; a model
			// can drop either half individually afterwards.
			case "vision":
				next.add("images");
				next.add("files");
				break;
			default:
				break;
		}
	}
	return [...next];
}

/**
 * Capabilities in force for a model: its own declared list when present,
 * otherwise whatever it inherits from the provider.
 */
export function effectiveModelCapabilities(
	modelCapabilities: readonly ModelCapability[] | undefined,
	providerCapabilities: readonly string[] | undefined,
): ModelCapability[] {
	return modelCapabilities && modelCapabilities.length > 0
		? [...modelCapabilities]
		: inheritedModelCapabilities(providerCapabilities);
}

/** Returns the list with one capability toggled. */
export function toggleModelCapability(
	capabilities: readonly ModelCapability[],
	capability: ModelCapability,
): ModelCapability[] {
	return capabilities.includes(capability)
		? capabilities.filter((entry) => entry !== capability)
		: [...capabilities, capability];
}

/**
 * Builds the override persisted for a model.
 *
 * Only the individually editable capabilities are stored. `supportsReasoning`
 * travels explicitly because registration re-adds reasoning to a partial
 * capability list unless it is denied outright, so omitting it would make
 * "thinking off" impossible to express.
 */
export function toModelCapabilityOverride(
	capabilities: readonly ModelCapability[],
): ModelCapabilityOverride {
	const list = TOGGLE_CAPABILITIES.filter((capability) =>
		capabilities.includes(capability),
	);
	return {
		capabilities: list,
		supportsReasoning: list.includes("reasoning"),
	};
}

/**
 * True when a model's editable capabilities differ from what it would inherit,
 * i.e. the catalog holds a per-model override for it.
 */
export function hasCustomModelCapabilities(
	capabilities: readonly ModelCapability[],
	providerCapabilities: readonly string[] | undefined,
): boolean {
	const inherited = new Set(
		inheritedModelCapabilities(providerCapabilities).filter((capability) =>
			TOGGLE_CAPABILITIES.includes(capability),
		),
	);
	const own = capabilities.filter((capability) =>
		TOGGLE_CAPABILITIES.includes(capability),
	);
	return (
		own.length !== inherited.size ||
		own.some((capability) => !inherited.has(capability))
	);
}
