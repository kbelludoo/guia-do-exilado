// Usage: npm run test:hotkeys
const { assignHotkey, assignHotkeys, hotkeyGroup, movedActions, swappedActions } = await import('../renderer/src/web/ui/hotkey-swap.ts');

let errors = 0;
let checked = 0;
function same(got, want, label) {
  checked++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) {
    errors++;
    console.log(`ERRO: ${label}: ${a} != ${b}`);
  }
}

const keys = { passiveTree: 'Alt+T', followBuild: 'Alt+B', omnikey: 'Capslock', treeNext: 'E', treePrev: 'Q', gemSetNext: 'E', gemSetPrev: 'Q', hideout: '' };
same(assignHotkey(keys, 'passiveTree', 'Alt+B'), { followBuild: 'Alt+T', passiveTree: 'Alt+B' }, 'atalho já usado: os dois trocam');
same(assignHotkey(keys, 'passiveTree', 'Alt+K'), { passiveTree: 'Alt+K' }, 'atalho livre: só muda o escolhido');
same(assignHotkey(keys, 'passiveTree', 'Alt+T'), { passiveTree: 'Alt+T' }, 'mesmo atalho de novo: nada muda');
same(assignHotkey(keys, 'hideout', 'Alt+B'), { followBuild: '', hideout: 'Alt+B' }, 'sem atalho antes: o outro fica sem');
same(assignHotkey(keys, 'followBuild', 'CapsLock'), { omnikey: 'Alt+B', followBuild: 'CapsLock' }, 'Caps Lock sem diferença de maiúscula');
same(assignHotkey(keys, 'treePrev', 'E'), { treeNext: 'Q', treePrev: 'E' }, 'teclas da árvore trocam entre si');
same(assignHotkey(keys, 'treePrev', 'E').gemSetNext, undefined, 'teclas das gemas não mexem nas da árvore');
same(assignHotkey(keys, 'passiveTree', ''), { passiveTree: '' }, 'apagar o atalho não mexe nos outros');
const both = { treePrev: 'A', treeNext: 'B', gemSetPrev: 'Q' };
same(assignHotkeys(both, [['treePrev', 'Q'], ['treeNext', 'E']]), { treePrev: 'Q', treeNext: 'E', gemSetPrev: 'Q' }, 'restaurar duas teclas de uma linha muda as duas');
same(assignHotkeys({ treePrev: 'E', treeNext: 'Q' }, [['treePrev', 'Q'], ['treeNext', 'E']]), { treePrev: 'Q', treeNext: 'E' }, 'restaurar um par invertido');
same(assignHotkey({ a: 'F5', b: 'F5', c: 'F6' }, 'c', 'F5'), { a: 'F6', b: '', c: 'F5' }, 'dois já repetidos: só o primeiro recebe a tecla antiga');
same(assignHotkey({ guideHold: 'Escape', hideout: 'F5' }, 'guideHold', 'F5'), { hideout: '', guideHold: 'F5' }, 'ESC solto do guia não vai para outra ação');
same(assignHotkey({ guideHold: 'F5', hideout: 'Ctrl+H' }, 'hideout', 'F5'), { guideHold: 'Ctrl+H', hideout: 'F5' }, 'combinação também serve para a tecla de segurar');
same(assignHotkey({ guideHold: 'F5', hideout: 'Ctrl+/' }, 'hideout', 'F5'), { guideHold: '', hideout: 'F5' }, 'tecla que não dá para segurar não vai para o guia');
same(assignHotkey({ guideHold: 'F6', hideout: 'F5' }, 'hideout', 'F6'), { guideHold: 'F5', hideout: 'F6' }, 'tecla F troca com a de segurar');
same(swappedActions({ priceCheck: 'Ctrl+D', next: '' }, 'next', 'Ctrl+D'), [{ id: 'priceCheck', key: '' }], 'aviso: o Ver preço ficou sem tecla');
same(swappedActions(keys, 'passiveTree', 'Alt+B'), [{ id: 'followBuild', key: 'Alt+T' }], 'aviso: a outra ação ganhou a tecla antiga');
same(swappedActions(keys, 'passiveTree', 'Alt+K'), [], 'tecla livre: nenhum aviso');
same(swappedActions(keys, 'passiveTree', 'Alt+T'), [], 'mesma tecla: nenhum aviso');
{
  // Regression: restoring a key another action was using left that action with no key and no warning.
  const now = { hideout: '', macroMenu: 'F5', next: 'F2' };
  same(movedActions(now, assignHotkeys(now, [['hideout', 'F5']]), ['hideout']), [{ id: 'macroMenu', key: '' }], 'restaurar: avisa quem ficou sem tecla');
  const pair = { treePrev: 'A', treeNext: 'Q' };
  same(movedActions(pair, assignHotkeys(pair, [['treePrev', 'Q'], ['treeNext', 'E']]), ['treePrev', 'treeNext']), [], 'restaurar o par: a própria linha não vira aviso');
}
same([hotkeyGroup('passiveTree'), hotkeyGroup('treeZoomIn'), hotkeyGroup('gemSetPrev')], ['global', 'tree', 'gem'], 'grupos');

console.log(errors ? `\n${errors} de ${checked} conferências falharam.` : `atalhos: ${checked} conferências OK`);
process.exit(errors ? 1 : 0);
