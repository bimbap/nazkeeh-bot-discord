'use strict';

const fs = require('node:fs');
const path = require('node:path');

function collectJsFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      files.push(fullPath);
    }
  }

  return files.sort();
}

function loadCommands(commandsDir = path.resolve(__dirname, '..', 'commands')) {
  const files = collectJsFiles(commandsDir);
  const commands = [];

  for (const filePath of files) {
    const command = require(filePath);
    if (!command || !command.data || typeof command.execute !== 'function') {
      throw new Error(`Invalid command module: ${filePath}`);
    }
    const category = path.basename(path.dirname(filePath));
    commands.push({ ...command, category, filePath });
  }

  return commands;
}

function loadEvents(eventsDir = path.resolve(__dirname, '..', 'events')) {
  const files = collectJsFiles(eventsDir);
  const events = [];

  for (const filePath of files) {
    const event = require(filePath);
    if (!event || !event.name || typeof event.execute !== 'function') {
      throw new Error(`Invalid event module: ${filePath}`);
    }
    events.push(event);
  }

  return events;
}

module.exports = {
  loadCommands,
  loadEvents,
};
