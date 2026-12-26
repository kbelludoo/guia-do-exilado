// Usage: npm run test:tools (Macros, Alarms and Notes screens, with the real components)
import { collector, installTsHarness, provide } from './fixtures/test-harness.mjs';

const t = collector('ferramentas');
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v) };
globalThis.window = globalThis;
globalThis.setInterval = () => 0;
let asked = [];
let answer = true;
globalThis.confirm = (text) => {
  asked.push(text);
  return answer;
};

class ConfigService {}
class I18n {}
const ui = { '../ui/icon.component': { IconComponent: class {} }, '../ui/click-outside.directive': { ClickOutsideDirective: class {} }, '../ui/hotkey-field.component': { HotkeyFieldComponent: class {} } };
installTsHarness({ virtual: { '../background/config.service': { ConfigService }, '../i18n/i18n': { I18n, TPipe: class {} }, ...ui } });
const { DestroyRef } = await import('@angular/core').catch(() => ({}));
const items = [
  { id: 'a', label: 'Hideout', command: '/hideout' },
  { id: 'b', label: 'Sair', command: '/exit' },
];
const cfg = { macros: { items } };
provide(ConfigService, { config: () => cfg, loaded: () => true, update: (fn) => Object.assign(cfg, fn(cfg)) });
provide(I18n, { t: (k, p) => k + (p?.name ? ':' + p.name : ''), lang: () => 'pt-BR', locale: () => 'pt-BR' });
if (DestroyRef) provide(DestroyRef, { onDestroy: () => undefined });

const web = '../renderer/src/web/';
const { ToolsService } = await import(web + 'tools/tools.service.ts');
const { MacrosComponent } = await import(web + 'macros/macros.component.ts');
const { staysOnMacros, tabOf } = await import(web + 'tools/tool-tabs.ts');
const { NotesComponent } = await import(web + 'notes/notes.component.ts');
const { AlarmsComponent } = await import(web + 'alarms/alarms.component.ts');
const { amountText } = await import(web + 'live-search/live-view.ts');

// --- Macros: an edit is never lost without asking
{
  const m = new MacrosComponent();
  m.pick(items[0]);
  m.pick(items[1]);
  t.same([asked.length, m.editing()], [0, 'b'], 'sem mudança não pergunta');
  m.patch('label', 'Outro nome');
  m.pick(items[1]);
  t.same([asked.length, m.draft().label], [0, 'Outro nome'], 'clicar na macro já aberta não mexe na edição');
  answer = false;
  m.pick(items[0]);
  t.same([asked, m.editing(), m.draft().label], [['macros.discardConfirm:Sair'], 'b', 'Outro nome'], 'Cancelar mantém a edição');
  m.startNew();
  t.same([asked.length, m.editing()], [2, 'b'], 'Nova macro também pergunta');
  answer = true;
  m.pick(items[0]);
  t.same([m.editing(), m.draft().label], ['a', 'Hideout'], 'OK descarta e abre a outra');
  m.patch('label', 'Casa');
  asked = [];
  m.commit();
  m.pick(items[1]);
  t.same([asked.length, cfg.macros.items[0].label], [0, 'Casa'], 'depois de salvar não pergunta');
}

// --- Tools: which changes of screen leave the Macros tab
{
  const stays = (tab, url = '/ferramentas' + (tab ? '?tab=' + tab : '')) => staysOnMacros(url, tab);
  t.same([stays(null), stays('macros'), stays('nada')], [true, true, true], 'ficar em Macros não pergunta');
  t.same([stays('craft'), stays(null, '/campanha'), stays('macros', '/regex?tab=macros')], [false, false, false], 'outra aba ou outra tela pergunta');
  t.same([tabOf('notes'), tabOf('pob')], ['notes', 'macros'], 'aba desconhecida abre Macros');
}

// --- Notes
{
  const tools = new ToolsService();
  provide(ToolsService, tools);
  const n = new NotesComponent();
  const first = tools.addNote({ icon: 'target', title: 'Objetivos da liga', text: '', tasks: ['Comprar uma arma melhor'] });
  const second = tools.addNote({ icon: 'edit', title: 'Outra', text: 'texto livre', tasks: [] });
  const found = (q) => {
    n.search.set(q);
    const ids = n.shown().map((x) => x.id);
    n.search.set('');
    return ids;
  };
  t.same(found('ARMA melhor'), [first], 'a pesquisa olha as tarefas');
  t.same(found('livre'), [second], 'e continua olhando o texto');
  t.same(found('nada disso'), [], 'sem resultado');
  const note = (id) => tools.notes().find((x) => x.id === id);
  n.selected.set(first);
  n.setTaskDraft(note(first), 'meta da primeira');
  t.same([n.taskDraft(note(second)), n.taskDraft(note(first))], ['', 'meta da primeira'], 'a tarefa em digitação fica na nota dela');
  n.addTask(note(second));
  t.same(note(second).tasks.length, 0, 'Enter na outra nota não grava nada');
  n.addTask(note(first));
  t.same([note(first).tasks.at(-1).text, n.taskDraft(note(first))], ['meta da primeira', ''], 'grava na nota certa e limpa o campo');
}

// --- Alarms
{
  const tools = new ToolsService();
  provide(ToolsService, tools);
  const a = new AlarmsComponent();
  a.editPreset(tools.presets()[0]);
  a.setDraftMin(50000);
  a.savePreset();
  t.same(tools.presets()[0].secs, 999 * 60, 'alarme salvo: até 999 min, como no alarme novo');
  a.editPreset(tools.presets()[0]);
  a.setDraftMin('');
  t.same(a.draft().min, 1, 'campo vazio vira 1');
  const field = (value, max) => {
    const target = { value };
    a.fixField({ target }, max);
    return target.value;
  };
  t.same([field('99999', 999), field('-5', 999), field('77', 59), field('05', 59), field('', 59), field('999', 999)], ['999', '0', '59', '05', '', '999'], 'o campo mostra o número que vale');

  for (let i = 0; i < 4; i++) tools.addAlarm(60_000 * (i + 1), 'alarme ' + (i + 1));
  tools.alarms.update((l) => l.map((x, i) => (i === 3 ? { ...x, state: 'ringing', endsAt: null, left: 0 } : x)));
  t.same(tools.hudAlarms().map((x) => [x.label, x.ringing]), [['alarme 4', true], ['alarme 1', false], ['alarme 2', false]], 'HUD: o quarto alarme tocando aparece');

  const [last] = tools.alarms().slice(-1);
  const now = () => tools.alarms().find((x) => x.id === last.id);
  tools.snoozeAlarm(last.id);
  t.same([now().left, now().total, Math.round(tools.pctOf(now()))], [300_000, 240_000, 0], '"Mais 5 min" conta 5 minutos e guarda a duração do alarme');
  tools.restartAlarm(last.id);
  t.same([now().left, Math.round(tools.pctOf(now()))], [240_000, 0], 'recomeçar volta para a duração original');
  tools.addAlarmAt(0, 'pela hora');
  const [clock] = tools.alarms().slice(-1);
  tools.snoozeAlarm(clock.id);
  tools.restartAlarm(clock.id);
  t.same(tools.alarms().slice(-1)[0].left, 300_000, 'alarme pela hora recomeça com os 5 minutos');
}

// --- Live search prices
t.same([amountText(7.5, 'pt-BR'), amountText(7.5, 'en-US'), amountText(1500, 'pt-BR'), amountText(0.0125, 'pt-BR')], ['7,5', '7.5', '1500', '0,0125'], 'preço no formato do idioma');

t.done();
