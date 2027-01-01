import { describe, expect, it } from "vitest";
import type { Skill } from "@/shared/types";
import { filterSlashItems, renderSkillPrompt } from "@/skills/slash";

describe("skill prompts with bilingual names", () => {
	const skills: Skill[] = [
		{
			id: "skill_zh",
			name: "问候助手",
			slash: "/greet-zh",
			description: "用中文问候",
			prompt: "请用中文问候 {{input}}",
			createdAt: 0,
			updatedAt: 0,
		},
		{
			id: "skill_en",
			name: "Greeting Helper",
			slash: "/greet-en",
			description: "Greet in English",
			prompt: "Greet {{args}} in English",
			createdAt: 0,
			updatedAt: 0,
		},
	];

	it("keeps Chinese and English slash commands independently matchable", () => {
		expect(
			filterSlashItems(skills, "greet")
				.map((s) => s.id)
				.sort(),
		).toEqual(["skill_en", "skill_zh"]);
		expect(filterSlashItems(skills, "中文").map((s) => s.id)).toEqual(["skill_zh"]);
		expect(filterSlashItems(skills, "english").map((s) => s.id)).toEqual(["skill_en"]);
	});

	it("renders the Chinese template without undefined when args are empty", () => {
		const rendered = renderSkillPrompt(skills[0]!, "");
		expect(rendered).toBe("请用中文问候 ");
		expect(rendered).not.toContain("undefined");
	});

	it("renders English args and appends nothing for placeholder templates", () => {
		expect(renderSkillPrompt(skills[1]!, "Ada")).toBe("Greet Ada in English");
	});

	it("treats slash matching as case-insensitive but keeps stored slash verbatim", () => {
		expect(filterSlashItems(skills, "GREET-EN")[0]?.slash).toBe("/greet-en");
	});
});
