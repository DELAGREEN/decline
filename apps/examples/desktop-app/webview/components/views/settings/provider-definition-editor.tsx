"use client";

import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Provider, ProviderDefinitionUpdate } from "@/lib/provider-schema";
import { cn } from "@/lib/utils";

/** Provider-level capability chips, matching the Add Provider dialog. */
const PROVIDER_CAPABILITY_OPTIONS = [
	"streaming",
	"tools",
	"reasoning",
	"vision",
	"prompt-cache",
] as const;

type ProviderCapabilityOption = (typeof PROVIDER_CAPABILITY_OPTIONS)[number];

const INPUT_CLASS =
	"w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:ring-1 focus:ring-ring";

/** One editable header pair; `id` keeps row identity stable while typing. */
interface HeaderRow {
	id: number;
	key: string;
	value: string;
}

let nextHeaderRowId = 0;

function toHeaderRows(
	headers: Record<string, string> | undefined,
): HeaderRow[] {
	return Object.entries(headers ?? {}).map(([key, value]) => ({
		id: nextHeaderRowId++,
		key,
		value,
	}));
}

function headersRecord(rows: HeaderRow[]): Record<string, string> {
	return Object.fromEntries(
		rows
			.map((row) => [row.key.trim(), row.value] as const)
			.filter(([key]) => key.length > 0),
	);
}

/**
 * Provider-definition form for user-defined providers: the same fields the
 * Add Provider dialog collects, editable afterwards. Built-in providers own
 * their catalog, so callers render this only for `provider.custom`.
 *
 * Every field commits on blur/selection and saves automatically — API key and
 * endpoint overrides stay in `ProviderDetailContent`'s config fields.
 */
export function ProviderDefinitionEditor({
	provider,
	disabled = false,
	onUpdate,
}: {
	provider: Provider;
	disabled?: boolean;
	onUpdate: (update: ProviderDefinitionUpdate) => void;
}) {
	const [name, setName] = useState(provider.name);
	const [baseUrl, setBaseUrl] = useState(provider.baseUrl ?? "");
	const [modelsSourceUrl, setModelsSourceUrl] = useState(
		provider.modelsSourceUrl ?? "",
	);
	const [timeoutMs, setTimeoutMs] = useState(
		provider.timeoutMs !== undefined ? String(provider.timeoutMs) : "",
	);
	const [headers, setHeaders] = useState<HeaderRow[]>(() =>
		toHeaderRows(provider.headers),
	);
	const [showAdvanced, setShowAdvanced] = useState(false);

	// The committed header map is stable; a fresh object identity from a
	// catalog reload must not wipe an edit that is still being typed.
	const committedHeadersKey = JSON.stringify(provider.headers ?? {});

	// Re-sync drafts once the catalog reflects a committed save.
	useEffect(() => setName(provider.name), [provider.name]);
	useEffect(() => setBaseUrl(provider.baseUrl ?? ""), [provider.baseUrl]);
	useEffect(
		() => setModelsSourceUrl(provider.modelsSourceUrl ?? ""),
		[provider.modelsSourceUrl],
	);
	useEffect(
		() =>
			setTimeoutMs(
				provider.timeoutMs !== undefined ? String(provider.timeoutMs) : "",
			),
		[provider.timeoutMs],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the serialized committed map
	useEffect(
		() => setHeaders(toHeaderRows(provider.headers)),
		[committedHeadersKey],
	);

	const capabilities = provider.capabilities ?? [];
	const selectedDefaultModel = provider.defaultModelId ?? "";
	const defaultModelOptions =
		provider.modelList?.map((model) => model.id) ?? [];
	if (
		selectedDefaultModel &&
		!defaultModelOptions.includes(selectedDefaultModel)
	) {
		defaultModelOptions.unshift(selectedDefaultModel);
	}

	const toggleCapability = (capability: ProviderCapabilityOption) => {
		const next = capabilities.includes(capability)
			? capabilities.filter((entry) => entry !== capability)
			: [...capabilities, capability];
		onUpdate({ capabilities: next.length > 0 ? next : null });
	};

	const commitName = () => {
		const trimmed = name.trim();
		if (trimmed.length === 0 || trimmed === provider.name) return;
		onUpdate({ name: trimmed });
	};

	const commitBaseUrl = () => {
		const trimmed = baseUrl.trim();
		if (trimmed.length === 0 || trimmed === (provider.baseUrl ?? "")) return;
		onUpdate({ baseUrl: trimmed });
	};

	const commitModelsSourceUrl = () => {
		const trimmed = modelsSourceUrl.trim();
		if (trimmed === (provider.modelsSourceUrl ?? "")) return;
		onUpdate({ modelsSourceUrl: trimmed.length > 0 ? trimmed : null });
	};

	const commitTimeout = () => {
		const trimmed = timeoutMs.trim();
		const parsed = trimmed.length > 0 ? Number.parseInt(trimmed, 10) : null;
		const next = parsed !== null && Number.isFinite(parsed) ? parsed : null;
		if (next === (provider.timeoutMs ?? null)) return;
		onUpdate({ timeoutMs: next });
	};

	const commitHeaders = () => {
		const record = headersRecord(headers);
		if (JSON.stringify(record) === committedHeadersKey) return;
		onUpdate({ headers: Object.keys(record).length > 0 ? record : null });
	};

	const updateHeader = (id: number, field: "key" | "value", value: string) => {
		setHeaders((current) =>
			current.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
		);
	};

	const removeHeader = (id: number) => {
		const next = headers.filter((row) => row.id !== id);
		setHeaders(next);
		// Removal is a discrete action, so it commits right away.
		const record = headersRecord(next);
		onUpdate({ headers: Object.keys(record).length > 0 ? record : null });
	};

	return (
		<div className="flex flex-col gap-5">
			<div className="flex flex-col gap-4">
				<div>
					<Label className="mb-2 block text-xs font-medium text-muted-foreground">
						Provider Name
					</Label>
					<input
						className={INPUT_CLASS}
						disabled={disabled}
						onBlur={commitName}
						onChange={(event) => setName(event.target.value)}
						placeholder="My Provider"
						type="text"
						value={name}
					/>
				</div>
				<div>
					<Label className="mb-2 block text-xs font-medium text-muted-foreground">
						Base URL
					</Label>
					<input
						className={INPUT_CLASS}
						disabled={disabled}
						onBlur={commitBaseUrl}
						onChange={(event) => setBaseUrl(event.target.value)}
						placeholder="https://api.example.com/v1"
						type="url"
						value={baseUrl}
					/>
				</div>
				<div>
					<Label className="mb-2 block text-xs font-medium text-muted-foreground">
						Model Source URL (Optional)
					</Label>
					<input
						className={INPUT_CLASS}
						disabled={disabled}
						onBlur={commitModelsSourceUrl}
						onChange={(event) => setModelsSourceUrl(event.target.value)}
						placeholder="https://api.example.com/v1/models"
						type="url"
						value={modelsSourceUrl}
					/>
				</div>
				<div>
					<Label className="mb-2 block text-xs font-medium text-muted-foreground">
						Default Model
					</Label>
					<select
						className="w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
						disabled={disabled || defaultModelOptions.length === 0}
						onChange={(event) =>
							onUpdate({
								defaultModelId:
									event.target.value.length > 0 ? event.target.value : null,
							})
						}
						value={selectedDefaultModel}
					>
						{defaultModelOptions.map((modelId) => (
							<option key={modelId} value={modelId}>
								{modelId}
							</option>
						))}
					</select>
				</div>
				<div>
					<Label className="mb-1.5 block text-xs font-medium text-muted-foreground">
						Provider Capabilities
					</Label>
					<p className="mb-3 text-xs text-muted-foreground">
						Defaults every model inherits. Override them per model below when an
						endpoint hosts models with different abilities.
					</p>
					<div className="flex flex-wrap gap-1.5">
						{PROVIDER_CAPABILITY_OPTIONS.map((capability) => (
							<Button
								aria-pressed={capabilities.includes(capability)}
								className="h-7 rounded-lg px-2.5 text-xs font-medium"
								disabled={disabled}
								key={capability}
								onClick={() => toggleCapability(capability)}
								size="xs"
								type="button"
								variant="toolbar"
							>
								{capability.replace(/-/g, " ")}
							</Button>
						))}
					</div>
				</div>
			</div>
			<div className="overflow-hidden rounded-lg border border-border">
				<Button
					aria-expanded={showAdvanced}
					className="flex w-full items-center justify-between px-4 py-3 text-sm font-medium text-foreground/40"
					onClick={() => setShowAdvanced((open) => !open)}
					type="button"
					variant="ghost"
				>
					Advanced Settings
					<ChevronDown
						className={cn(
							"h-4 w-4 text-muted-foreground transition-transform",
							showAdvanced && "rotate-180",
						)}
					/>
				</Button>
				{showAdvanced ? (
					<div className="flex flex-col gap-5 border-t border-border px-4 py-4">
						<div>
							<Label className="mb-2 block text-xs font-medium text-muted-foreground">
								Timeout (ms)
							</Label>
							<input
								className={INPUT_CLASS}
								disabled={disabled}
								min={0}
								onBlur={commitTimeout}
								onChange={(event) => setTimeoutMs(event.target.value)}
								placeholder="30000"
								type="number"
								value={timeoutMs}
							/>
						</div>
						<div>
							<Label className="mb-2 block text-xs font-medium text-muted-foreground">
								Custom Headers
							</Label>
							<div className="flex flex-col gap-2">
								{headers.map((row) => (
									<div className="flex items-center gap-2" key={row.id}>
										<input
											className="flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 outline-none focus:ring-1 focus:ring-ring"
											disabled={disabled}
											onBlur={commitHeaders}
											onChange={(event) =>
												updateHeader(row.id, "key", event.target.value)
											}
											placeholder="Header name"
											type="text"
											value={row.key}
										/>
										<input
											className="flex-1 rounded-lg border border-border bg-input px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/50 outline-none focus:ring-1 focus:ring-ring"
											disabled={disabled}
											onBlur={commitHeaders}
											onChange={(event) =>
												updateHeader(row.id, "value", event.target.value)
											}
											placeholder="Value"
											type="text"
											value={row.value}
										/>
										<Button
											aria-label="Remove header"
											className="rounded-md p-2 text-muted-foreground transition-colors hover:text-destructive"
											disabled={disabled}
											onClick={() => removeHeader(row.id)}
											type="button"
											variant="ghost"
										>
											<Trash2 className="h-4 w-4" />
										</Button>
									</div>
								))}
								<Button
									className="flex w-fit items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors hover:text-foreground"
									disabled={disabled}
									onClick={() =>
										setHeaders((current) => [
											...current,
											{ id: nextHeaderRowId++, key: "", value: "" },
										])
									}
									type="button"
									variant="ghost"
								>
									<Plus className="h-3 w-3" />
									Add Header
								</Button>
							</div>
						</div>
					</div>
				) : null}
			</div>
		</div>
	);
}
