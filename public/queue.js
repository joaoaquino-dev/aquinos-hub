// Fila de mensagens enviadas enquanto a IA está respondendo.
export function createQueue() {
  let seq = 0;
  let items = [];

  return {
    get length() { return items.length; },
    list() { return items.slice(); },
    enqueue(payload) {
      const item = { id: ++seq, ...payload };
      items.push(item);
      return item;
    },
    unshift(payload) {
      const item = { id: ++seq, ...payload };
      items.unshift(item);
      return item;
    },
    shift() {
      return items.shift() ?? null;
    },
    remove(id) {
      const idx = items.findIndex(x => x.id === id);
      if (idx === -1) return null;
      return items.splice(idx, 1)[0];
    },
    clear() {
      items = [];
    },
    shouldDrain({ aborted = false, errored = false } = {}) {
      return !aborted && !errored && items.length > 0;
    },
  };
}
