<script setup lang="ts">
import type { EmbedData } from "~/avrae-pyodide/src/avraeRunner";
import MarkdownIt from "markdown-it";
import { computed } from "vue";

/** What Avrae sends, plus the other parts that a Discord embed can have. */
interface DiscordEmbed extends Partial<EmbedData> {
	url?: string;
	author?: { name?: string; url?: string; icon_url?: string };
	thumbnail?: { url: string };
	image?: { url: string };
	timestamp?: string;
}

const props = defineProps<{
	embed: DiscordEmbed;
	/** Shows the description as a plain message, without the embed around it. */
	plain?: boolean;
}>();

const md = new MarkdownIt({
	html: false,
	breaks: true,
	linkify: true,
	typographer: false
}).disable(["code", "hr", "image", "lheading", "reference", "table"]); // Markdown that Discord does not have

// Discord only links whole URLs, not every example.com
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

// Without the line ending that markdown-it adds, which would be shown as a second line break
md.renderer.rules.softbreak = () => "<br>";
md.renderer.rules.hardbreak = () => "<br>";

// __text__ is underlined in Discord, and bold in other Markdown
md.renderer.rules.strong_open = (tokens, idx) => tokens[idx].markup === "__" ? "<u>" : "<strong>";
md.renderer.rules.strong_close = (tokens, idx) => tokens[idx].markup === "__" ? "</u>" : "</strong>";

// Secure external links
md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
	tokens[idx].attrSet("target", "_blank");
	tokens[idx].attrSet("rel", "noopener noreferrer");
	return self.renderToken(tokens, idx, options);
};

// Render Markdown
const renderMarkdown = (content?: string, inline = false) => {
	if (!content)
		return "";

	// Avrae uses a bold space as an empty heading, and Discord also starts a code block in the middle of a line
	const text = content.replaceAll("** **", "\u200B").replace(/([^\n])```(\w*)\n/g, "$1\n```$2\n");
	return inline ? md.renderInline(text) : md.render(text);
};

/** Discord puts up to three inline fields next to each other, or two beside a thumbnail, and divides the row evenly. */
const fieldSpans = computed(() => {
	const fields = props.embed.fields ?? [];
	const perRow = props.embed.thumbnail?.url ? 2 : 3;
	const spans: number[] = [];
	while (spans.length < fields.length) {
		const row = fields.slice(spans.length, spans.length + perRow);
		const firstBlock = row.findIndex(field => !field.inline);
		const inlineCount = firstBlock === -1 ? row.length : firstBlock;
		if (!inlineCount)
			spans.push(12);
		for (let i = 0; i < inlineCount; i++)
			spans.push(12 / inlineCount);
	}
	return spans;
});

const embedColor = computed(() => {
	if (props.embed.color === undefined)
		return "rgb(var(--v-theme-primary))";

	return `#${props.embed.color.toString(16).padStart(6, "0")}`;
});

const timestamp = computed(() => {
	if (!props.embed.timestamp)
		return "";

	return new Date(props.embed.timestamp).toLocaleString();
});
</script>

<template>
	<div class="discord-embed" :class="{ 'has-thumbnail': embed.thumbnail?.url, 'plain': plain }" :style="{ borderLeftColor: embedColor }">
		<!-- Author -->
		<div v-if="embed.author" class="embed-author">
			<img v-if="embed.author.icon_url" :src="embed.author.icon_url" alt="" class="author-icon">
			<a v-if="embed.author.url" :href="embed.author.url" target="_blank" rel="noopener noreferrer">
				{{ embed.author.name }}
			</a>
			<span v-else>{{ embed.author.name }}</span>
		</div>

		<!-- Title -->
		<a
			v-if="embed.title && embed.url" :href="embed.url" target="_blank" rel="noopener noreferrer" class="embed-title"
			v-html="renderMarkdown(embed.title, true)"
		/>
		<div v-else-if="embed.title" class="embed-title" v-html="renderMarkdown(embed.title, true)" />

		<!-- Description -->
		<div v-if="embed.description" class="embed-description" v-html="renderMarkdown(embed.description)" />

		<!-- Fields -->
		<div v-if="embed.fields?.length" class="embed-fields">
			<div
				v-for="(field, index) in embed.fields" :key="index" class="embed-field"
				:style="{ gridColumn: `span ${fieldSpans[index]}` }"
			>
				<div class="field-name" v-html="renderMarkdown(field.name, true)" />
				<div class="field-value" v-html="renderMarkdown(field.value)" />
			</div>
		</div>

		<!-- Main image -->
		<img v-if="embed.image?.url" :src="embed.image.url" alt="" class="embed-image">

		<!-- Thumbnail -->
		<img v-if="embed.thumbnail?.url" :src="embed.thumbnail.url" alt="" class="embed-thumbnail">

		<!-- Footer -->
		<div v-if="embed.footer || embed.timestamp" class="embed-footer">
			<img v-if="embed.footer?.icon_url" :src="embed.footer.icon_url" alt="" class="footer-icon">
			<span class="footer-text">{{ embed.footer?.text }}<template v-if="embed.footer?.text && timestamp"> • </template>{{ timestamp }}</span>
		</div>
	</div>
</template>

<style scoped lang="less">
@import url("./discord.less");

// The sizes are Discord's own: 14px text on 18px lines, and 8px between the parts
.discord-embed {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	box-sizing: border-box;
	width: fit-content;
	max-width: 520px;
	padding: 0.5rem 1rem 1rem 0.75rem;
	border-left: 4px solid;
	border-radius: 4px;
	background: @discord-background;
	color: @discord-text;
	font-family: "gg sans", "Noto Sans", "Helvetica Neue", Helvetica, Arial, sans-serif;
	font-size: 0.875rem;
	font-weight: 400;
	line-height: 1.125rem;
	letter-spacing: normal;
	overflow-wrap: anywhere;

	> * {
		grid-column: 1;
		min-width: 0;
		margin-top: 0.5rem;
	}

	&.has-thumbnail {
		grid-template-columns: minmax(0, 1fr) auto;
	}

	&.plain {
		max-width: none;
		min-width: min(100%, 20rem); // so the status block of each turn has the same width, unless it is longer
		padding: 0;
		border: none;
		background: none;
	}
}

.embed-author {
	display: flex;
	align-items: center;
	color: @discord-title;
	font-weight: 600;

	a {
		.discord-link();

		color: inherit;
	}
}

.author-icon {
	width: 24px;
	height: 24px;
	margin-right: 0.5rem;
	border-radius: 50%;
	object-fit: cover;
}

.embed-title {
	color: @discord-title;
	font-size: 1rem;
	font-weight: 600;
	line-height: 1.375rem;
}

a.embed-title {
	.discord-link();
}

.embed-fields {
	display: grid;
	grid-template-columns: repeat(12, minmax(0, 1fr));
	gap: 0.5rem;
}

.field-name {
	margin-bottom: 2px;
	color: @discord-title;
	font-weight: 600;
}

.embed-image {
	display: block;
	max-width: 100%;
	max-height: 300px;
	margin-top: 1rem;
	border-radius: 4px;
	object-fit: contain;
}

.embed-thumbnail {
	grid-row: 1 / span 5;
	grid-column: 2;
	max-width: 80px;
	max-height: 80px;
	margin-left: 1rem;
	border-radius: 4px;
	object-fit: contain;
	object-position: top center;
}

.embed-footer {
	display: flex;
	grid-column: 1 / -1;
	align-items: center;
	font-size: 0.75rem;
	font-weight: 500;
	line-height: 1rem;
}

.footer-text {
	white-space: pre-line;
}

.footer-icon {
	flex-shrink: 0;
	width: 20px;
	height: 20px;
	margin-right: 0.5rem;
	border-radius: 50%;
	object-fit: cover;
}

/* Markdown styling */
.embed-title,
.embed-description,
.field-name,
.field-value {
	:deep(p) {
		margin: 0;
		white-space: pre-wrap;
	}

	// an empty line between two paragraphs, as it was typed
	:deep(p + p) {
		margin-top: 1.125rem;
	}

	:deep(a) {
		.discord-link();
	}

	:deep(strong) {
		font-weight: 700;
	}

	:deep(h1),
	:deep(h2),
	:deep(h3) {
		margin: 0.5rem 0 0.25rem;
		color: @discord-title;
		font-size: 1rem;
		font-weight: 700;
		line-height: 1.375;
	}

	:deep(h1) {
		font-size: 1.5rem;
	}

	:deep(h2) {
		font-size: 1.25rem;
	}

	:deep(ul),
	:deep(ol) {
		margin: 0.25rem 0 0 1rem;
		padding: 0;
	}

	:deep(li) {
		margin-bottom: 0.25rem;
	}

	:deep(code) {
		margin: -0.2em 0;
		padding: 0.2em;
		border-radius: 4px;
		background: @discord-code;
		color: inherit;
		font-family: @discord-monospace;
		font-size: 85%;
		font-weight: inherit;
		white-space: pre-wrap;
	}

	:deep(pre) {
		margin: 0.375rem 0 0;
		padding: 0.5em;
		border-radius: 4px;
		background: @discord-code;

		code {
			margin: 0;
			padding: 0;
			font-size: 0.875rem;
		}
	}

	:deep(blockquote) {
		margin: 0;
		padding: 0 0.5rem 0 0.75rem;
		border-left: 4px solid;
		border-left-color: @discord-border;
		border-radius: 4px;
	}
}
</style>
