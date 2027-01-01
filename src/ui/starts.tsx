import { useState } from "react";
import { useWords } from "../i18n";
import type { TargetName } from "../i18n/zh";
import type { StartValue } from "../solver/startValues";
import { times } from "./nodes";

const FIRST_STARTS = 4;

/** Three digits: the odds behind these numbers are estimates. */
const rough = (n: number) => Number(n.toPrecision(3));

function Worth({
  value,
  formatMoney,
}: {
  value: StartValue["value"];
  formatMoney: (ex: number) => string;
}) {
  const { m } = useWords();
  if (value.mode === "steps") return <b>{m.startUses(times(value.uses, m))}</b>;
  return <b>{m.startWorth(formatMoney(rough(value.money)))}</b>;
}

/** What half-made items are worth as the start, the best first within each rarity. */
export function Starts({
  starts,
  freshUses,
  baseRarity,
  name,
  formatMoney,
  busy,
  onStart,
}: {
  starts: readonly StartValue[];
  freshUses: number;
  baseRarity: 0 | 1;
  name: TargetName;
  formatMoney: (ex: number) => string;
  busy: boolean;
  onStart: (start: StartValue) => void;
}) {
  const { m } = useWords();
  const [open, setOpen] = useState<Readonly<Record<number, boolean>>>({});
  const cost = ({ value: v }: StartValue) =>
    v.mode === "cost" ? -v.money : v.uses;
  return (
    <div className={`starts ${busy ? "stale" : ""}`}>
      <h2>{m.startsTitle}</h2>
      <p>
        {starts[0].value.mode === "cost"
          ? m.startsNote(baseRarity)
          : m.startsNoteSteps(baseRarity, times(freshUses, m))}
      </p>
      {([1, 2] as const).map((rarity) => {
        const list = starts
          .filter((s) => s.rarity === rarity)
          .sort((a, b) => cost(a) - cost(b));
        if (list.length === 0) return null;
        const shown = open[rarity] ? list : list.slice(0, FIRST_STARTS);
        return (
          <section
            key={rarity}
            className={rarity === 1 ? "magic" : "rare-item"}
          >
            <h3>{m.rarity[rarity]}</h3>
            <ul>
              {shown.map((s) => {
                const names = s.targets.map((t) => name(t));
                return (
                  <li key={s.targets.join()}>
                    <button
                      type="button"
                      disabled={busy}
                      title={m.startWith(
                        `${m.rarity[rarity]} ${names.join(" + ")}`,
                      )}
                      onClick={() => onStart(s)}
                    >
                      <span>
                        {names.map((n) => (
                          <span key={n}>{n}</span>
                        ))}
                      </span>
                      <Worth value={s.value} formatMoney={formatMoney} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {list.length > shown.length && (
              <button
                type="button"
                className="chip"
                onClick={() => setOpen({ ...open, [rarity]: true })}
              >
                {m.moreStarts(list.length - shown.length)}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
