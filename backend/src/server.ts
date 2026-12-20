import http from "node:http";
// App
import { app } from "@/utilities/constants";
// Setup database connection
import { startConnection } from "@/utilities/database";
import { createFrontendRenderer } from "@/utilities/frontend";
import { createFrontendHandler } from "@/utilities/frontendHandler";
import { log } from "@/utilities/logger";
import { errorHandler } from "@/utilities/middleware";

import { routes } from "~/shared";

import discord from "./logic/external/discord";
import { startPatreonSync } from "./logic/external/patreon";

// Import logic files
import "./logic";

// Import badwords
import "./utilities/badwords";

const getFrontendHtml = createFrontendRenderer();
void startConnection().then(startPatreonSync);

// API 404
app.get(/\/api\/.*/, (req, res) => res.status(404).json({ error: "Path not found." }));

// Get frontend html
for (const route of routes.routes) {
	if (route.path.includes(".*"))
		continue;
	app.get(route.path, createFrontendHandler(route, getFrontendHtml));
}

// Serve the Vue not-found page for unmatched frontend URLs.
app.get(/.*/, createFrontendHandler(routes.routes.find(r => r.path === "/:pathMatch(.*)*")!, getFrontendHtml, "no-store"));

app.use(errorHandler);

// Start HTTP server
const httpServer = http.createServer(app);
httpServer.listen(Number.parseInt(process.env.port ?? "5000"), () => {
	log.info(`Server listening to port ${process.env.port ?? "5000"}`);
});

// Start discord bot
discord.login(process.env.discordBotToken!).catch(() => log.error("Failed to connect to discord bot"));
