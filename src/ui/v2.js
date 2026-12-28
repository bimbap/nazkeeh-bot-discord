'use strict';

const {
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');
const { COLORS } = require('./theme');

const V2_FLAG = MessageFlags.IsComponentsV2;
const EPHEMERAL = MessageFlags.Ephemeral;
const EPHEMERAL_V2 = MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;

function isHttpUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
}

function separator(large = false) {
  return new SeparatorBuilder()
    .setDivider(true)
    .setSpacing(large ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
}

function textBlock(markdown) {
  return new TextDisplayBuilder().setContent(String(markdown || ' ').slice(0, 4000));
}

/**
 * Build a native Discord Components V2 Container (Dyno-style clean dividers).
 * NOTE: Messages using MessageFlags.IsComponentsV2 must NOT include `content` or `embeds`.
 */
function buildContainer({
  color = COLORS.BRAND,
  header,
  thumbnailUrl,
  sections = [],
  mediaUrl,
  footer,
} = {}) {
  const container = new ContainerBuilder().setAccentColor(color);
  let hasContent = false;

  if (header) {
    if (isHttpUrl(thumbnailUrl)) {
      const section = new SectionBuilder()
        .addTextDisplayComponents(textBlock(header))
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl.trim()));
      container.addSectionComponents(section);
    } else {
      container.addTextDisplayComponents(textBlock(header));
    }
    hasContent = true;
  }

  for (const block of sections) {
    const clean = String(block || '').trim();
    if (!clean) continue;
    if (hasContent) {
      container.addSeparatorComponents(separator());
    }
    container.addTextDisplayComponents(textBlock(clean));
    hasContent = true;
  }

  if (isHttpUrl(mediaUrl)) {
    if (hasContent) {
      container.addSeparatorComponents(separator());
    }
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(mediaUrl.trim())
      )
    );
    hasContent = true;
  }

  if (footer) {
    if (hasContent) {
      container.addSeparatorComponents(separator());
    }
    const subtext = String(footer)
      .split('\n')
      .map((line) => (line.trim().startsWith('-#') ? line.trim() : `-# ${line.trim()}`))
      .join('\n');
    container.addTextDisplayComponents(textBlock(subtext));
  }

  return container;
}

function v2Payload({ container, actionRows = [], ephemeral = false } = {}) {
  return {
    components: [container, ...actionRows],
    flags: ephemeral ? EPHEMERAL_V2 : V2_FLAG,
  };
}

module.exports = {
  COLORS,
  V2_FLAG,
  EPHEMERAL,
  EPHEMERAL_V2,
  separator,
  textBlock,
  buildContainer,
  v2Payload,
};
