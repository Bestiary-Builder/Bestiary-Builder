import type { AttackModel, Statblock } from "~/shared";
import { describe, expect, it } from "vitest";
import { defaultStatblock } from "~/shared";
import { startRename } from "../renameCreature";

const createCreature = (name: string, description = "", automation: AttackModel | AttackModel[] | null = null): Statblock => {
	const data = structuredClone(defaultStatblock);
	data.description.name = name;
	data.features.actions = [{ name: `${name} Rage`, description, automation }];
	return data;
};

const renameText = (oldName: string, newName: string, text: string, isProperNoun = false) => {
	const data = createCreature(oldName, text);
	data.description.isProperNoun = isProperNoun;
	startRename(data)(newName);
	return data.features.actions[0].description;
};

describe("startRename", () => {
	it("keeps the casing of each mention", () => {
		expect(renameText("Goblin Boss", "Orc Chief", "The goblin boss's axe. Goblin Boss! GOBLIN BOSS! Goblin boss."))
			.toBe("The orc chief's axe. Orc Chief! ORC CHIEF! Orc chief.");
		expect(renameText("Goblin", "Grib", "the goblin attacks", true)).toBe("the Grib attacks");
	});

	it("only replaces whole words, and leaves links alone", () => {
		expect(renameText("Ogre", "Troll", "Progress of an ogre-like ogre: https://example.com/ogre.png"))
			.toBe("Progress of an troll-like troll: https://example.com/ogre.png");
	});

	it("handles names with special characters", () => {
		expect(renameText("Kra (Elder)", "$& Bob", "Kra (Elder) sleeps")).toBe("$& Bob sleeps");
		expect(renameText("Élan", "Moose", "The élan and the élans")).toBe("The moose and the élans");
	});

	it("updates the other texts of the creature", () => {
		const data = createCreature("Goblin");
		data.description.description = "A goblin.";
		data.misc.featureHeaderTexts.legendary = "The goblin can take $NUM$ legendary actions.";
		data.spellcasting.casterSpells.customDescription = "The goblin casts spells.";
		data.core.languages = ["Goblin"];
		startRename(data)("Wolf");
		expect(data.description.description).toBe("A wolf.");
		expect(data.misc.featureHeaderTexts.legendary).toBe("The wolf can take $NUM$ legendary actions.");
		expect(data.spellcasting.casterSpells.customDescription).toBe("The wolf casts spells.");
		expect(data.features.actions[0].name).toBe("Wolf Rage");
		expect(data.core.languages).toEqual(["Goblin"]);
	});

	it("updates automation without breaking expressions", () => {
		const createAutomation = (name: string, literal: string): AttackModel => ({
			_v: 2,
			name: `${name} Rage`,
			thumb: "https://example.com/goblin.png",
			automation: [
				{ type: "variable", name: "goblin", value: "1" },
				{ type: "condition", condition: `goblin and caster.get_effect('${literal} Rage')`, onTrue: [], onFalse: [] },
				{ type: "damage", damage: "1d6 [goblin]" },
				{
					type: "ieffect2",
					name: `${name} Rage`,
					desc: `${name} {goblin} {caster.get_effect('${literal} Rage')}`,
					attacks: [{ attack: { _v: 2, name, automation: [{ type: "text", text: `The ${name} hits` }] } }],
					buttons: [{ label: `Stop ${name}`, automation: [] }],
				},
			],
		});
		const data = createCreature("Goblin", "", [createAutomation("Goblin", "Goblin")]);
		const rename = startRename(data);
		rename("Kro'gath");
		expect(data.features.actions[0].automation).toEqual([createAutomation("Kro'gath", "Kro\\'gath")]);

		data.description.name = "Kro'gath";
		startRename(data)("Goblin");
		expect(data.features.actions[0].automation).toEqual([createAutomation("Goblin", "Goblin")]);
	});

	it("keeps following the name while it is typed", () => {
		const data = createCreature("Goblin", "The goblin and a Goblin.");
		const rename = startRename(data);
		for (const name of ["Gobli", "G", "", "O", "Or", "Orc "])
			rename(name);
		expect(data.features.actions[0].description).toBe("The orc and a Orc.");
		rename("Goblin");
		expect(data.features.actions[0].description).toBe("The goblin and a Goblin.");
	});
});
