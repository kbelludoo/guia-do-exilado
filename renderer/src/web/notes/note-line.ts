export interface NoteLine {
  text: string;
  done: boolean;
}

// What a closed note shows: the next task, else the start of the text. done = every task is ticked.
export function noteLine(n: { text: string; tasks: { text: string; done: boolean }[] }): NoteLine {
  const next = n.tasks.find((t) => !t.done);
  if (next) return { text: next.text, done: false };
  if (n.tasks.length) return { text: '', done: true };
  return { text: n.text.split('\n').find((l) => l.trim())?.trim() ?? '', done: false };
}
