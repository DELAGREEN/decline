import { describe, expect, it } from "vitest";
import { displayVersion, rebrandText } from "./brand";

describe("rebrandText", () => {
	it("renames the product name in display copy", () => {
		expect(rebrandText("Cline Hub")).toBe("Decline Hub");
		expect(rebrandText("Sign in with Cline")).toBe("Sign in with Decline");
		expect(rebrandText("Cline's first run")).toBe("Decline's first run");
		expect(rebrandText("ClinePass is closed")).toBe("DeclinePass is closed");
	});

	it("keeps identifiers, commands and file names untouched", () => {
		expect(rebrandText("cline-cli")).toBe("cline-cli");
		expect(rebrandText("cline doctor fix")).toBe("cline doctor fix");
		expect(rebrandText("cline_mcp_settings.json")).toBe(
			"cline_mcp_settings.json",
		);
		expect(rebrandText("@cline/core")).toBe("@cline/core");
		expect(rebrandText("~/.cline")).toBe("~/.cline");
	});

	it("keeps links and the license attribution intact", () => {
		expect(rebrandText("https://github.com/Cline/Cline")).toBe(
			"https://github.com/Cline/Cline",
		);
		expect(rebrandText("Read https://cline.bot/announcement now")).toBe(
			"Read https://cline.bot/announcement now",
		);
		expect(rebrandText("© 2026 Cline Bot Inc.")).toBe("© 2026 Cline Bot Inc.");
		expect(rebrandText("Cline Bot Inc. ships Cline")).toBe(
			"Cline Bot Inc. ships Decline",
		);
	});

	it("is idempotent", () => {
		const once = rebrandText("Cline Hub is ready");
		expect(rebrandText(once)).toBe(once);
	});
});

describe("displayVersion", () => {
	it("shows the build/pre-release separator as an underscore", () => {
		expect(displayVersion("0.0.1+pre")).toBe("0.0.1_pre");
		expect(displayVersion("0.0.1-pre")).toBe("0.0.1_pre");
		// The public label is already underscore-separated and passes through.
		expect(displayVersion("0.0.1_pre")).toBe("0.0.1_pre");
		expect(displayVersion("0.0.52")).toBe("0.0.52");
	});
});
