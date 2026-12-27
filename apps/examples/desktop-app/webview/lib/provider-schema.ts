import type {
	ModelCapability,
	ModelCapabilityOverride,
	ModelModality,
	ModelOperation,
	ModelOperationMode,
	ModelToolName,
	ProviderAuthInfo,
} from "@cline/shared/browser";

/** Which tier of the Cline recommended-models feed featured a model. */
export type ProviderModelFeaturedTier = "recommended" | "free" | "subscribed";

export interface ProviderModelFeatured {
	tier: ProviderModelFeaturedTier;
	/** Position within the tier, preserving the feed's intentional order. */
	rank: number;
	/** Feed marketing tags, e.g. "NEW" or "BEST". */
	tags: string[];
}

export interface ProviderModel {
	id: string;
	name: string;
	description?: string;
	/** Set by the SDK for cline/cline-pass models featured by the feed. */
	featured?: ProviderModelFeatured;
	operation?: ModelOperation;
	operationModes?: ModelOperationMode[];
	contextWindow?: number;
	supportsAttachments?: boolean;
	supportsVision?: boolean;
	supportsReasoning?: boolean;
	/** Effective capability list (provider defaults + per-model overrides). */
	capabilities?: ModelCapability[];
	inputModalities?: ModelModality[];
	outputModalities?: ModelModality[];
}

export type {
	ModelCapability,
	ModelCapabilityOverride,
	ModelModality,
	ModelOperation,
	ModelOperationMode,
};

export type ProviderConfigFieldType =
	| "text"
	| "password"
	| "url"
	| "number"
	| "select"
	| "boolean";

export type ProviderConfigFieldPrimitive = string | number | boolean | null;

export interface ProviderConfigFieldOption {
	label: string;
	value: Exclude<ProviderConfigFieldPrimitive, null>;
}

export interface ProviderConfigField {
	path: string;
	label: string;
	type: ProviderConfigFieldType;
	description?: string;
	placeholder?: string;
	required?: boolean;
	secret?: boolean;
	options?: ProviderConfigFieldOption[];
	defaultValue?: ProviderConfigFieldPrimitive;
}

export interface Provider {
	modelTools?: ModelToolName[];
	auth?: ProviderAuthInfo;
	id: string;
	name: string;
	models: number | null;
	color: string;
	letter: string;
	enabled: boolean;
	/**
	 * Sidecar-computed readiness: true when the persisted settings hold real
	 * credentials or a usable keyless endpoint, unlike `enabled` which is set
	 * by any persisted entry (including ones seeded by legacy migration).
	 */
	configured?: boolean;
	apiKey?: string;
	oauthAccessTokenPresent?: boolean;
	baseUrl?: string;
	/** Endpoint-owned model catalog, when the provider has one. */
	modelsSourceUrl?: string;
	/** Persisted request timeout in milliseconds. */
	timeoutMs?: number;
	/** Custom request headers persisted with the provider. */
	headers?: Record<string, string>;
	docUrl?: string;
	docLabel?: string;
	defaultModelId?: string;
	capabilities?: string[];
	/** True for user-defined providers whose catalog this app can rewrite. */
	custom?: boolean;
	authDescription?: string;
	baseUrlDescription?: string;
	configFields?: ProviderConfigField[];
	configValues?: Record<string, ProviderConfigFieldPrimitive>;
	modelList?: ProviderModel[];
}

export interface ProviderSettingsUpdate {
	apiKey?: string;
	baseUrl?: string;
	configValues?: Record<string, ProviderConfigFieldPrimitive>;
}

/**
 * Provider-definition edit submitted through `update_provider_models`. Every
 * field is optional, `null` clears the stored value and an absent key leaves
 * it untouched — mirrors `HubProviderModelsUpdateInput` in the SDK.
 */
export interface ProviderDefinitionUpdate {
	name?: string;
	baseUrl?: string;
	headers?: Record<string, string> | null;
	timeoutMs?: number | null;
	models?: string[];
	defaultModelId?: string | null;
	modelsSourceUrl?: string | null;
	capabilities?: string[] | null;
	modelCapabilities?: Record<string, ModelCapabilityOverride | null>;
}

export interface ProviderCatalogResponse {
	providers: Provider[];
	settingsPath: string;
	voiceInput?: VoiceInputSelection;
}

export interface VoiceInputSelection {
	providerId: string;
	modelId: string;
}

export interface ProviderModelsResponse {
	providerId: string;
	models: ProviderModel[];
}
