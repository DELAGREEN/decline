import { describe, expect, it } from "vitest";
import {
	effectiveModelCapabilities,
	hasCustomModelCapabilities,
	inheritedModelCapabilities,
	toggleModelCapability,
	toModelCapabilityOverride,
} from "./model-capabilities";

describe("inheritedModelCapabilities", () => {
	it("maps provider capabilities onto the model capabilities they imply", () => {
		expect(
			inheritedModelCapabilities([
				"streaming",
				"tools",
				"reasoning",
				"prompt-cache",
			]),
		).toEqual(["streaming", "tools", "reasoning", "prompt-cache"]);
		// Provider-level vision means "images and files", matching the SDK's
		// toModelCapabilities().
		expect(inheritedModelCapabilities(["vision"])).toEqual(["images", "files"]);
	});

	it("ignores unknown and undeclared capability lists", () => {
		expect(inheritedModelCapabilities(undefined)).toEqual([]);
		expect(inheritedModelCapabilities([])).toEqual([]);
		expect(inheritedModelCapabilities(["oauth", "popular"])).toEqual([]);
	});
});

describe("effectiveModelCapabilities", () => {
	it("prefers the model's own list over the inherited defaults", () => {
		expect(
			effectiveModelCapabilities(["streaming"], ["vision", "reasoning"]),
		).toEqual(["streaming"]);
	});

	it("falls back to the inherited defaults when the model declares nothing", () => {
		expect(effectiveModelCapabilities(undefined, ["vision"])).toEqual([
			"images",
			"files",
		]);
		expect(effectiveModelCapabilities([], ["reasoning"])).toEqual([
			"reasoning",
		]);
	});
});

describe("toggleModelCapability", () => {
	it("adds and removes a single capability", () => {
		expect(toggleModelCapability(["images"], "reasoning")).toEqual([
			"images",
			"reasoning",
		]);
		expect(toggleModelCapability(["images", "files"], "images")).toEqual([
			"files",
		]);
	});
});

describe("toModelCapabilityOverride", () => {
	it("keeps only the editable capabilities and records reasoning explicitly", () => {
		expect(
			toModelCapabilityOverride([
				"images",
				"tools",
				"reasoning",
				"streaming",
				"video",
			]),
		).toEqual({
			capabilities: ["images", "reasoning", "streaming"],
			supportsReasoning: true,
		});
	});

	it("denies reasoning when the toggles exclude it", () => {
		expect(toModelCapabilityOverride(["files"])).toEqual({
			capabilities: ["files"],
			supportsReasoning: false,
		});
	});
});

describe("hasCustomModelCapabilities", () => {
	it("is false while the model matches what it inherits", () => {
		expect(
			hasCustomModelCapabilities(
				["images", "files", "streaming", "tools"],
				["vision", "streaming"],
			),
		).toBe(false);
	});

	it("is true as soon as an editable capability diverges", () => {
		expect(hasCustomModelCapabilities(["files"], ["vision"])).toBe(true);
		expect(hasCustomModelCapabilities(["reasoning"], [])).toBe(true);
	});
});
