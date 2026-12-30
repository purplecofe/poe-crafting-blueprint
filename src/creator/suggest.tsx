import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { AffixSide } from '../data/types';
import { useWords, type Messages } from '../i18n';
import { MATERIALS } from '../rules/mechanicsRegistry';
import { Img } from '../ui/cards';
import { loadModNames, searchNames, type ModName } from './modNames';

const MAX_TEXT = 5000;
const SHOWN = 60;

interface Choice {
  readonly name: string;
  readonly side?: AffixSide;
  readonly iconPath?: string;
}
type Choices = readonly Choice[] | 'loading' | 'failed';

function useModNames(wanted: boolean): readonly ModName[] | 'loading' | 'failed' {
  const { locale } = useWords();
  const [mods, setMods] = useState<readonly ModName[] | 'loading' | 'failed'>('loading');
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    loadModNames(locale).then((x) => gone || setMods(x), () => gone || setMods('failed'));
    return () => void (gone = true);
  }, [wanted, locale]);
  return mods;
}

/** The list under a field. Only the field with the focus has one, so its ids are used once. `query` is null while it is closed. */
function useSuggest(all: Choices, query: string | null, what: keyof Messages['creator']['choices'], choose: (name: string) => void, close: () => void) {
  const { creator } = useWords().m;
  const words = creator.choices[what];
  /** -1: nothing yet, so Enter does not take anything. */
  const [active, setActive] = useState(-1);
  const open = query !== null;
  const found = useMemo(() => (query === null || typeof all === 'string' ? [] : searchNames(all, query)), [all, query]);
  const shown = found.slice(0, SHOWN);
  useEffect(() => {
    if (open) document.getElementById(`b-choice-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (!open || e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') close();
    else if (shown.length === 0) return;
    else if (e.key === 'ArrowDown') setActive((active + 1) % shown.length);
    else if (e.key === 'ArrowUp') setActive((Math.max(active, 0) + shown.length - 1) % shown.length);
    else if (e.key === 'Enter' && shown[active]) choose(shown[active].name);
    else return;
    e.preventDefault();
  };
  const field = {
    onKeyDown,
    'aria-autocomplete': 'list', 'aria-controls': open ? 'b-choices' : undefined, 'aria-activedescendant': open && shown[active] ? `b-choice-${active}` : undefined,
  } as const;
  const list = open && (
    // Pressing the mouse must not take the focus from the field, or the list would close first.
    <div className="choices-list" onMouseDown={(e) => e.preventDefault()}>
      <ul id="b-choices" role="listbox" aria-label={words.name}>
        {shown.map((x, i) => (
          <li key={`${x.side}${x.name}`} id={`b-choice-${i}`} role="option" aria-selected={i === active} onClick={() => choose(x.name)}>
            {x.iconPath && <Img path={x.iconPath} />}
            <span className={x.side ? 'mod' : 'cur'}>{x.name}</span>
            {x.side && <small>{creator.side[x.side]}</small>}
          </li>
        ))}
      </ul>
      {all === 'loading' ? <small>{words.loading}</small>
        : all === 'failed' ? <small className="bad">{words.failed}</small>
        : found.length === 0 ? <small>{words.none}</small>
        : found.length > SHOWN && <small>{creator.moreChoices(found.length - SHOWN)}</small>}
    </div>
  );
  return { field, list, setActive };
}

const CLOSE = { '{': '}', '[': ']' } as const;
type Mark = keyof typeof CLOSE;

/** The `{modifier}` or `[currency]` the caret is in, closed or still being typed. */
function markAt(text: string, caret: number) {
  const typed = /([{[])([^{}[\]\n]*)$/.exec(text.slice(0, caret));
  if (!typed) return null;
  const mark = typed[1] as Mark;
  const start = caret - typed[2].length;
  const rest = /^([^{}[\]\n]*)([}\]])/.exec(text.slice(caret));
  return rest?.[2] === CLOSE[mark]
    ? { mark, start, end: caret + rest[0].length, query: typed[2] + rest[1] }
    : { mark, start, end: caret, query: typed[2] };
}

/** A text whose `{modifiers}` and `[currencies]` are completed from the game's lists. Anything else can still be typed. */
export function MarkedText({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const { m, nameOf } = useWords();
  const box = useRef<HTMLTextAreaElement>(null);
  /** Null while the list is closed. */
  const [caret, setCaret] = useState<number | null>(null);
  const at = caret === null ? null : markAt(value, caret);
  const mods = useModNames(at?.mark === '{');
  const materials = useMemo(() => MATERIALS.map((x) => ({ name: nameOf(x), iconPath: x.iconPath })), [nameOf]);

  const moveTo = (to: number | null) => {
    setCaret(to);
    setActive(0);
  };
  const put = (from: number, to: number, text: string, caretAt: number) => {
    const next = value.slice(0, from) + text + value.slice(to);
    if (next.length > MAX_TEXT) return false;
    onChange(next);
    // The caret can only be placed once React has written the new text.
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(caretAt, caretAt);
    });
    return true;
  };
  const choose = (name: string) => {
    if (at && put(at.start, at.end, name + CLOSE[at.mark], at.start + name.length + 1)) moveTo(null);
  };
  const { field, list, setActive } = useSuggest(at?.mark === '[' ? materials : mods, at?.query ?? null, at?.mark === '[' ? 'cur' : 'mod', choose, () => setCaret(null));
  const start = (mark: Mark) => {
    // A field without the focus reports the start of its text.
    const pos = box.current && box.current === document.activeElement ? box.current.selectionStart : value.length;
    const here = markAt(value, pos);
    if (here?.mark === mark) {
      box.current?.focus();
      return moveTo(pos);
    }
    // Marks do not nest, so a new one goes after the one the caret is in.
    const from = here ? here.end : pos;
    if (put(from, from, mark + CLOSE[mark], from + 1)) moveTo(from + 1);
  };

  return (
    <div className="field">
      <label>
        <span>{label}</span>
        <textarea
          ref={box} rows={2} maxLength={MAX_TEXT} value={value} {...field}
          onChange={(e) => {
            onChange(e.target.value);
            moveTo(e.target.selectionStart);
          }}
          onSelect={(e) => e.currentTarget.selectionStart !== caret && moveTo(e.currentTarget.selectionStart)}
          onBlur={() => moveTo(null)}
        />
      </label>
      {list}
      <div className="inserts" onMouseDown={(e) => e.preventDefault()}>
        <button className="more" onClick={() => start('{')}>{m.creator.insertAffix}</button>
        <button className="more" onClick={() => start('[')}>{m.creator.insertMaterial}</button>
      </div>
    </div>
  );
}

/** One affix of an item. The list opens with everything on that side, and narrows once something is typed. */
export function AffixField({ label, side, value, replace, onChange, onChoose }: {
  label: string;
  side: AffixSide;
  value: string;
  /** The text only says that the place is empty, so typing starts over. */
  replace: boolean;
  onChange: (v: string) => void;
  onChoose: (v: string) => void;
}) {
  const { m } = useWords();
  const [query, setQuery] = useState<string | null>(null);
  const mods = useModNames(query !== null);
  const own = useMemo(() => (typeof mods === 'string' ? mods : mods.filter((x) => x.side === side)), [mods, side]);
  const show = (q: string | null, first: number) => {
    setQuery(q);
    setActive(first);
  };
  const { field, list, setActive } = useSuggest(own, query, 'mod', (name) => {
    onChoose(name);
    show(null, -1);
  }, () => setQuery(null));
  return (
    <>
      <input
        role="combobox" aria-expanded={query !== null} autoComplete="off" aria-label={label} placeholder={m.creator.findAffix} maxLength={MAX_TEXT} value={value} {...field}
        onFocus={(e) => {
          if (replace) e.target.select();
          show('', -1);
        }}
        onClick={() => query === null && show('', -1)}
        onChange={(e) => {
          onChange(e.target.value);
          show(e.target.value, 0);
        }}
        onBlur={() => show(null, -1)}
      />
      {list}
    </>
  );
}
