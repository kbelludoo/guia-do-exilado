'use strict';
const { clipboard, ClipboardItem } = require('electron');

// What can be written back; formats of a single program would come back incomplete.
const SAVEABLE = /^(text\/plain|text\/html|text\/rtf|image\/png)$/i;

// Electron's items are a live view of the clipboard and write() refuses them: the contents are taken out now.
async function readContents() {
  const contents = {};
  let skipped = false;
  for (const item of await clipboard.read()) {
    for (const type of item.types) {
      if (SAVEABLE.test(type)) contents[type] = await item.getType(type);
      else skipped = true;
    }
  }
  return { contents, skipped };
}

const isEmpty = (contents) => !Object.keys(contents).length;

async function writeContents(contents) {
  if (isEmpty(contents)) clipboard.clear();
  else await clipboard.write([new ClipboardItem(contents)]);
}

module.exports = { readContents, writeContents, isEmpty };
