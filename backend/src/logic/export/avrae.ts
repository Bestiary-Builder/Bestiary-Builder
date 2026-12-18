import { app } from "@/utilities/constants";
import { getBestiary, getCreaturesByBestiary, incrementBestiaryViewCount } from "@/utilities/database";
import { log } from "@/utilities/logger";
import { getCreatureData } from "~/shared";

export { getCreatureData };

// Export data
app.get("/api/public/bestiary/:id", (req, res) => res.redirect(`/api/export/bestiary/${req.params.id}`));
app.get("/api/export/bestiary/:id", async (req, res) => {
	/////////////////////////////////////////////////////////////////////////////////////
	/// / STOP. EDITING THIS FUNCTION CAN BREAK AVRAE IMPORTS. TEST BEFORE CHANGING  ////
	///////////////////////////////////////////////////////////////////////////////////
	try {
		const id = req.params.id;
		if (!id)
			return res.status(400).json({ error: "Bestiary id not valid." });
		const bestiary = await getBestiary(id);
		if (!bestiary)
			return res.status(404).json({ error: "No bestiary with that id found." });
		if (bestiary.status === "private")
			return res.status(401).json({ error: "This bestiary is private" });
		// Increment view count
		incrementBestiaryViewCount(id);
		// Get creatures
		const creatures = [];
		const creatureRecords = await getCreaturesByBestiary(id);
		for (const creature of creatureRecords) {
			const stats = creature.stats;
			try {
				const creatureData = getCreatureData(stats);
				creatures.push(creatureData);
			}
			catch (err) {
				log.log("critical", err);
				return res.status(500).json({ error: `Error exporting ${stats.description.name}. Please contact the developers of Bestiary Builder, not Avrae.` });
			}
		}
		// Return bestiary in specific format
		const data = {
			metadata: {
				name: bestiary.name,
				description: bestiary.description
			},
			creatures
		};
		log.info(`Export - Retrieved bestiary with the id ${id}`);
		return res.json(data);
	}
	catch (err) {
		log.log("critical", err);
		return res.status(500).json({ error: "Unknown server error occured. Please contact the developers of Bestiary Builder, not Avrae." });
	}
});
