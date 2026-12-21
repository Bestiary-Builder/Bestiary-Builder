export type Ruleset = "2014" | "2024";

export const CR_VALUES = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];

/** What a creature of a CR is expected to have. HP and damage are the highest value that still belongs to the CR. */
export interface Benchmark {
	cr: number;
	ac: number;
	maxHp: number;
	attackBonus: number;
	maxDamage: number;
	saveDc: number;
}

type Row = [ac: number, maxHp: number, attackBonus: number, maxDamage: number, saveDc: number];

const toBenchmarks = (rows: Row[]): Benchmark[] =>
	rows.map(([ac, maxHp, attackBonus, maxDamage, saveDc], i) => ({ cr: CR_VALUES[i], ac, maxHp, attackBonus, maxDamage, saveDc }));

// Monster Statistics by Challenge Rating, Dungeon Master's Guide (2014), page 274.
const DMG_ROWS: Row[] = [
	[13, 6, 3, 1, 13],
	[13, 35, 3, 3, 13],
	[13, 49, 3, 5, 13],
	[13, 70, 3, 8, 13],
	[13, 85, 3, 14, 13],
	[13, 100, 3, 20, 13],
	[13, 115, 4, 26, 13],
	[14, 130, 5, 32, 14],
	[15, 145, 6, 38, 15],
	[15, 160, 6, 44, 15],
	[15, 175, 6, 50, 15],
	[16, 190, 7, 56, 16],
	[16, 205, 7, 62, 16],
	[17, 220, 7, 68, 16],
	[17, 235, 8, 74, 17],
	[17, 250, 8, 80, 17],
	[18, 265, 8, 86, 18],
	[18, 280, 8, 92, 18],
	[18, 295, 8, 98, 18],
	[18, 310, 9, 104, 18],
	[19, 325, 10, 110, 19],
	[19, 340, 10, 116, 19],
	[19, 355, 10, 122, 19],
	[19, 400, 10, 140, 19],
	[19, 445, 11, 158, 20],
	[19, 490, 11, 176, 20],
	[19, 535, 11, 194, 20],
	[19, 580, 12, 212, 21],
	[19, 625, 12, 230, 21],
	[19, 670, 12, 248, 21],
	[19, 715, 13, 266, 22],
	[19, 760, 13, 284, 22],
	[19, 805, 13, 302, 22],
	[19, 850, 14, 320, 23],
];

/*
 * Fitted to the SRD creatures in backend/src/staticData, as calculated by this code: effective HP and AC, and damage per round.
 * So when the calculation itself changes, these have to be fitted again. The tarrasque is the only one
 * above CR 24, so from there on they grow like the DMG's table instead.
 */
export const HIGHEST_CALIBRATED_CR = 24;

const SRD_ROWS_2014: Row[] = [
	[11, 5, 3, 2, 9],
	[12, 11, 3, 5, 10],
	[12, 19, 4, 8, 11],
	[13, 28, 4, 11, 11],
	[13, 39, 4, 14, 11],
	[14, 53, 5, 18, 12],
	[14, 73, 6, 22, 12],
	[15, 100, 6, 28, 13],
	[16, 120, 7, 33, 14],
	[16, 131, 7, 38, 14],
	[17, 142, 8, 43, 14],
	[18, 155, 8, 48, 15],
	[19, 169, 9, 54, 15],
	[19, 182, 9, 60, 16],
	[20, 196, 10, 66, 16],
	[20, 211, 10, 72, 17],
	[20, 226, 10, 79, 17],
	[21, 243, 11, 86, 18],
	[21, 262, 11, 94, 18],
	[21, 281, 12, 103, 19],
	[22, 306, 12, 110, 19],
	[22, 336, 13, 116, 20],
	[22, 368, 14, 122, 21],
	[23, 404, 14, 129, 21],
	[23, 444, 15, 136, 22],
	[23, 487, 16, 143, 23],
	[24, 535, 16, 151, 23],
	[24, 587, 17, 159, 24],
	[24, 632, 17, 177, 24],
	[24, 677, 17, 195, 24],
	[24, 722, 18, 213, 25],
	[24, 767, 18, 231, 25],
	[24, 812, 18, 249, 25],
	[24, 857, 19, 267, 26],
];

const SRD_ROWS_2024: Row[] = [
	[12, 5, 3, 2, 10],
	[12, 11, 4, 5, 10],
	[12, 18, 4, 8, 10],
	[13, 27, 4, 11, 11],
	[13, 39, 5, 14, 11],
	[14, 53, 5, 19, 12],
	[14, 73, 6, 25, 13],
	[15, 99, 6, 33, 14],
	[16, 120, 7, 40, 15],
	[16, 131, 7, 45, 15],
	[17, 144, 8, 51, 15],
	[17, 157, 8, 57, 16],
	[18, 172, 9, 64, 16],
	[19, 186, 9, 72, 16],
	[19, 198, 9, 80, 17],
	[19, 211, 10, 89, 17],
	[19, 225, 10, 100, 18],
	[19, 239, 11, 111, 18],
	[20, 255, 11, 124, 18],
	[20, 271, 12, 138, 19],
	[20, 295, 12, 149, 19],
	[20, 327, 13, 157, 20],
	[21, 363, 14, 165, 20],
	[21, 403, 14, 173, 21],
	[21, 447, 15, 182, 22],
	[22, 495, 15, 192, 22],
	[22, 549, 16, 202, 23],
	[22, 609, 17, 212, 24],
	[22, 654, 17, 230, 24],
	[22, 699, 17, 248, 24],
	[22, 744, 18, 266, 25],
	[22, 789, 18, 284, 25],
	[22, 834, 18, 302, 25],
	[22, 879, 19, 320, 26],
];

/** "srd" is calibrated with official creatures, "dmg" is the table the Dungeon Master's Guide published in 2014 */
export type BenchmarkSource = "srd" | "dmg";

const SRD_BENCHMARKS: Record<Ruleset, Benchmark[]> = { 2014: toBenchmarks(SRD_ROWS_2014), 2024: toBenchmarks(SRD_ROWS_2024) };
const DMG_BENCHMARKS = toBenchmarks(DMG_ROWS);

export const getBenchmarks = (ruleset: Ruleset, source: BenchmarkSource): Benchmark[] =>
	source === "dmg" ? DMG_BENCHMARKS : SRD_BENCHMARKS[ruleset];

/** The DMG rounds a CR that's exactly in between up. Official creatures turn out to match better when it's rounded down. */
export const nearestCr = (value: number, source: BenchmarkSource) =>
	CR_VALUES.reduce((best, cr) => {
		const difference = Math.abs(cr - value) - Math.abs(best - value);
		return difference < 0 || (difference === 0 && source === "dmg") ? cr : best;
	});
