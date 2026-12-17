<script setup lang="ts">
import { computed } from "vue";
import MarkdownIt from "markdown-it";

interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

interface DiscordEmbed {
  title?: string;
  url?: string;
  description?: string;
  color?: number;
  author?: {
    name?: string;
    url?: string;
    icon_url?: string;
  };
  thumbnail?: {
    url: string;
  };
  image?: {
    url: string;
  };
  fields?: EmbedField[];
  footer?: {
    text?: string;
    icon_url?: string;
  };
  timestamp?: string;
}

const props = defineProps<{
  embed: DiscordEmbed;
}>();

const md = new MarkdownIt({
  html: false,
  breaks: true,
  linkify: true,
  typographer: false,
});

// Secure external links
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet("target", "_blank");
  tokens[idx].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, idx, options);
};

// Render Markdown
const renderMarkdown = (content?: string, inline = false) => {
  if (!content) return "";

  return inline
    ? md.renderInline(content)
    : md.render(content);
};

const embedColor = computed(() => {
  if (props.embed.color === undefined) return "rgb(var(--v-theme-primary))";

  return `#${props.embed.color.toString(16).padStart(6, "0")}`;
});

const timestamp = computed(() => {
  if (!props.embed.timestamp) return "";

  return new Date(props.embed.timestamp).toLocaleString();
});
</script>

<template>
  <div class="discord-embed" :style="{ borderLeftColor: embedColor }">

    <!-- Author -->
    <div v-if="embed.author" class="embed-author">
      <img
        v-if="embed.author.icon_url"
        :src="embed.author.icon_url"
        class="author-icon"
      />

      <a
        v-if="embed.author.url"
        :href="embed.author.url"
        target="_blank"
        rel="noopener noreferrer"
      >
        {{ embed.author.name }}
      </a>

      <span v-else>{{ embed.author.name }}</span>
    </div>

    <!-- Title -->
    <a
      v-if="embed.title && embed.url"
      :href="embed.url"
      target="_blank"
      rel="noopener noreferrer"
      class="embed-title"
      v-html="renderMarkdown(embed.title, true)"
    />

    <div
      v-else-if="embed.title"
      class="embed-title"
      v-html="renderMarkdown(embed.title, true)"
    />

    <!-- Description -->
    <div
      v-if="embed.description"
      class="embed-description"
      v-html="renderMarkdown(embed.description)"
    />

    <!-- Thumbnail -->
    <img
      v-if="embed.thumbnail?.url"
      :src="embed.thumbnail.url"
      class="embed-thumbnail"
    />

    <!-- Fields -->
    <div v-if="embed.fields?.length" class="embed-fields">
      <div
        v-for="(field, index) in embed.fields"
        :key="index"
        class="embed-field"
        :class="{ inline: field.inline }"
      >
        <div
          class="field-name"
          v-html="renderMarkdown(field.name, true)"
        />

        <div
          class="field-value"
          v-html="renderMarkdown(field.value)"
        />
      </div>
    </div>

    <!-- Main image -->
    <img
      v-if="embed.image?.url"
      :src="embed.image.url"
      class="embed-image"
    />

    <!-- Footer -->
    <div v-if="embed.footer || embed.timestamp" class="embed-footer">
      <img
        v-if="embed.footer?.icon_url"
        :src="embed.footer.icon_url"
        class="footer-icon"
      />

      <span>{{ embed.footer?.text }}</span>
      <span v-if="timestamp"> · {{ timestamp }}</span>
    </div>

  </div>
</template>

<style scoped>
.discord-embed {
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 520px;
  padding: 16px;
  border-left: 4px solid;
  border-radius: 4px;
  background: #2b2d31;
  color: #dbdee1;
  font-family: Arial, sans-serif;
  font-size: 14px;
  overflow: hidden;
}

.embed-author {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  font-weight: 600;
}

.embed-author a,
.embed-title {
  color: rgb(var(--v-theme-primary));
  text-decoration: none;
}

.author-icon {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  object-fit: cover;
}

.embed-title {
  display: block;
  margin-bottom: 8px;
  font-weight: 700;
  font-size: 16px;
}

.embed-description {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.4;
  margin-bottom: 12px;
}

.embed-thumbnail {
  float: right;
  width: 80px;
  height: 80px;
  margin: 0 0 8px 12px;
  border-radius: 4px;
  object-fit: cover;
}

.embed-fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 8px;
  margin-top: 12px;
}

.embed-field {
  min-width: 0;
  grid-column: span 2;
}

.embed-field.inline {
  grid-column: span 1;
}

.field-name {
  font-weight: 700;
  margin-bottom: 4px;
  font-size: 1rem;
}

.field-value {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.4;
}

.embed-image {
  display: block;
  max-width: 100%;
  max-height: 400px;
  margin-top: 12px;
  border-radius: 4px;
  object-fit: contain;
}

.embed-footer {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  color: #949ba4;
  font-size: 12px;
  flex-wrap: wrap;
}

.footer-icon {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  object-fit: cover;
}

/* Markdown styling */
.discord-embed :deep(p) {
  margin: 0 0 8px;
}

.discord-embed :deep(p:last-child) {
  margin-bottom: 0;
}

.discord-embed :deep(a) {
  color: #00a8fc;
  text-decoration: none;
}

.discord-embed :deep(a:hover) {
  text-decoration: underline;
}

.discord-embed :deep(code) {
  padding: 2px 4px;
  border-radius: 3px;
  background: #1e1f22;
  font-family: monospace;
}

.discord-embed :deep(pre) {
  padding: 10px;
  border-radius: 4px;
  background: #1e1f22;
  overflow-x: auto;
}

.discord-embed :deep(pre code) {
  padding: 0;
  background: transparent;
}

.discord-embed :deep(blockquote) {
  margin: 8px 0;
  padding-left: 12px;
  border-left: 4px solid #4e5058;
  color: #b5bac1;
}

.discord-embed :deep(ul),
.discord-embed :deep(ol) {
  margin: 8px 0;
  padding-left: 24px;
}

.discord-embed :deep(strong) {
  font-weight: 700;
}

.discord-embed :deep(em) {
  font-style: italic;
}

.discord-embed :deep(del) {
  text-decoration: line-through;
}
</style>