'use strict';
// The player's own character: a managed PoB file, the only build the Upgrader and the comparator use.

const CHARACTER_PROFILE_ID = 'character';
const CHARACTER_FILE = 'character.xml';

function profilesOf(config) {
  return Array.isArray(config?.pob?.profiles) ? config.pob.profiles : [];
}

// The character's profile only while config.character points to it and it has a file.
function characterProfile(config) {
  const id = String(config?.character?.profileId || '');
  if (!id) return null;
  return profilesOf(config).find((p) => p && p.id === id && p.xmlPath) || null;
}

Object.assign(exports, { CHARACTER_PROFILE_ID, CHARACTER_FILE, characterProfile });
