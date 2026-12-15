// A type-ahead text box: suggestions appear under the input as you type, arrow keys
// move through them, Enter or a click picks one, Escape or leaving the box closes them.
// Used for the country search and the bonus language question.

interface ComboboxOptions<T> {
  /** Suggestions for what's typed ([] closes the list). */
  search(text: string): T[];
  /** An option's inner HTML (escape any text). */
  render(item: T): string;
  /** Shown greyed out but still pickable. */
  disabled?(item: T): boolean;
  /** Runs on every keystroke, before the suggestions update. */
  onInput?(): void;
  onChoose(item: T): void;
  signal?: AbortSignal;
}

export function combobox<T>(input: HTMLInputElement, list: HTMLUListElement, o: ComboboxOptions<T>) {
  const on = { signal: o.signal };
  const optId = (i: number) => `${list.id}-${i}`;
  let items: T[] = [];
  let active = 0;

  const close = () => {
    list.hidden = true;
    items = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const highlight = (i: number) => {
    active = (i + items.length) % items.length;
    [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === active)));
    input.setAttribute('aria-activedescendant', optId(active));
  };
  const choose = (i: number) => {
    const item = items[i];
    if (item === undefined) return;
    close();
    o.onChoose(item);
  };

  input.addEventListener('input', () => {
    o.onInput?.();
    items = o.search(input.value);
    active = 0;
    if (!items.length) { close(); return; }
    list.innerHTML = items
      .map((it, i) => `<li role="option" id="${optId(i)}" aria-selected="${i === 0}"${o.disabled?.(it) ? ' aria-disabled="true"' : ''}>${o.render(it)}</li>`)
      .join('');
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-activedescendant', optId(0));
  }, on);
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); highlight(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(active - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') close();
  }, on);
  // Delayed so a click on a suggestion lands before the list closes.
  input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && close(), 150), on);
  list.addEventListener('pointerdown', (e) => {
    const li = (e.target as Element).closest('li');
    if (li) { e.preventDefault(); choose([...list.children].indexOf(li)); }
  }, on);

  close();
  return { close };
}
