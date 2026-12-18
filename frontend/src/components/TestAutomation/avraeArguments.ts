export interface AvraeArgument {
	/** How it is written, with what to fill in between < and >. */
	syntax: string;
	/** What is added to the arguments when it is picked from the list. */
	insert: string;
	description: string;
}

/** Picking one adds the argument without the part to fill in, such as "-t ". */
const arg = (syntax: string, description: string, insert = syntax.replace(/<[^>]*>.*$/, "")): AvraeArgument =>
	({ syntax, insert, description });

/** The arguments of `!attack` and `!cast` that Avrae reads while it runs automation, grouped as in its help. */
export const avraeArguments: { group: string; items: AvraeArgument[] }[] = [
	{
		group: "Targets",
		items: [
			arg("-t <target>", "Adds a target. Use quotes around a name with spaces, and -t \"name|args\" for arguments that only apply to that target."),
			arg("-rr <times>", "Repeats the automation for each target, such as for multiple attacks.")
		]
	},
	{
		group: "Attack rolls",
		items: [
			arg("adv", "Rolls with advantage."),
			arg("dis", "Rolls with disadvantage."),
			arg("eadv", "Rolls with Elven Accuracy: advantage with three dice."),
			arg("-b <bonus>", "Adds a bonus to the attack roll."),
			arg("-ac <ac>", "Overrides the target's AC."),
			arg("-criton <number>", "Also crits on this roll or higher, such as 19."),
			arg("-reroll <number>", "Rerolls this number once, such as 1 for Halfling Luck."),
			arg("hit", "Always hits."),
			arg("miss", "Always misses."),
			arg("crit", "Always crits."),
			arg("nocrit", "Never crits, not even on a 20.")
		]
	},
	{
		group: "Damage",
		items: [
			arg("-d <damage>", "Adds damage, such as 1d4[fire]."),
			arg("-c <damage>", "Adds damage on a crit only."),
			arg("-mi <minimum>", "Rolls every damage die as at least this number."),
			arg("-dtype <type>", "Changes all damage to this type, or one type to another with old>new."),
			arg("magical", "Makes the damage magical."),
			arg("silvered", "Makes the damage silvered."),
			arg("max", "Rolls every damage die as its highest number."),
			arg("savage", "Rolls the damage twice and keeps the higher total.")
		]
	},
	{
		group: "Saving throws",
		items: [
			arg("-dc <dc>", "Overrides the save DC."),
			arg("-save <ability>", "Overrides which save is rolled, such as dex."),
			arg("sadv", "Targets save with advantage."),
			arg("sdis", "Targets save with disadvantage."),
			arg("-sb <bonus>", "Adds a bonus to the targets' saves."),
			arg("pass", "Targets always pass their save."),
			arg("fail", "Targets always fail their save.")
		]
	},
	{
		group: "Ability checks",
		items: [
			arg("-cb <bonus>", "Adds a bonus to the targets' checks."),
			arg("cadv", "Targets make their checks with advantage."),
			arg("cdis", "Targets make their checks with disadvantage."),
			arg("-cdc <dc>", "Overrides the check DC.")
		]
	},
	{
		group: "Spells and resources",
		items: [
			arg("-l <level>", "Casts at a higher level."),
			arg("-i", "Ignores counters and spell slots, so nothing is used up."),
			arg("-mod <modifier>", "Overrides the spellcasting modifier."),
			arg("-with <ability>", "Casts with this ability's modifier, such as wis."),
			arg("noconc", "Does not need concentration.")
		]
	},
	{
		group: "Output",
		items: [
			arg("-title <title>", "Replaces the embed's title. [name] is the caster's name, and [aname] the action's."),
			arg("-phrase <text>", "Adds flavor text to the embed."),
			arg("-f \"<title>|<text>\"", "Adds a field to the embed.", "-f \"|\""),
			arg("-thumb <url>", "Adds a thumbnail to the embed."),
			arg("-h", "Hides rolls and the targets' stats, as for a hidden monster.")
		]
	}
];
