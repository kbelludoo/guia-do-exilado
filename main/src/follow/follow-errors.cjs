'use strict';
// Import failures carry a FollowErrorCode (ipc/types.ts); the IPC layer turns them into { ok: false, code, error }.
const { tr } = require('../app/lang.cjs');

const MESSAGES = {
  empty: ['Cole um código do PoB ou o link de uma build.', 'Paste a PoB code or a build link.'],
  unsupported: [
    'Esse link não é de um site aceito. Use pobb.in, pob.codes, poe.ninja, Maxroll, Mobalytics, PoE Vault, poe2db, pastebin ou rentry, ou cole o código do PoB.',
    'This link is not from a supported site. Use pobb.in, pob.codes, poe.ninja, Maxroll, Mobalytics, PoE Vault, poe2db, pastebin or rentry, or paste the PoB code.',
  ],
  network: [
    'Não foi possível abrir a build agora. Confira a internet e tente de novo.',
    'Could not open the build right now. Check your internet and try again.',
  ],
  blocked: [
    'O site não deixou abrir a build. Tente de novo mais tarde ou cole o código do PoB.',
    'The site did not let the build open. Try again later or paste the PoB code.',
  ],
  'not-found': [
    'Build não encontrada. Confira se o link está certo e se a build é pública.',
    'Build not found. Check the link and that the build is public.',
  ],
  invalid: [
    'Não deu para ler essa build. Confira o código ou o link.',
    'Could not read this build. Check the code or the link.',
  ],
  'no-pob': [
    'Esse guia não tem um link do Path of Building para importar. Abra o guia e siga por lá.',
    'This guide has no Path of Building link to import. Open the guide and follow it there.',
  ],
  cancelled: ['Importação cancelada.', 'Import cancelled.'],
  wait: ['Espere alguns segundos para atualizar de novo.', 'Wait a few seconds to update again.'],
  busy: [
    'Já tem uma build sendo importada. Espere ela terminar.',
    'A build is already being imported. Wait for it to finish.',
  ],
};

const CODES = new Set([
  'empty',
  'unsupported',
  'network',
  'blocked',
  'not-found',
  'invalid',
  'cancelled',
  'wait',
  'no-pob',
]);

class FollowError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function messageFor(key) {
  const m = MESSAGES[key] || MESSAGES.invalid;
  return tr(m[0], m[1]);
}

// "busy" has no code of its own in the contract: it travels as 'cancelled' with its own message.
function fail(key) {
  throw new FollowError(
    CODES.has(key) ? key : key === 'busy' ? 'cancelled' : 'invalid',
    messageFor(key),
  );
}

function toReply(err) {
  if (err instanceof FollowError) return { ok: false, code: err.code, error: err.message };
  return { ok: false, code: 'invalid', error: messageFor('invalid') };
}

Object.assign(exports, { FollowError, fail, toReply });
