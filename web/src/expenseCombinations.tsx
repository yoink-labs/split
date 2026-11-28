import { Picker } from "./picker";
import { useEffect, useRef, useState } from "react";
import { Form, useLedger, value } from "./context";
import { minor, moneyCompact, type Expense, type Group } from "./data";
import { type CombinationSuggestion } from "../../worker/src/combinationMath";

export function ExpenseCombinations({ group, chosen, select, onInspect }: {
  group: Group;
  chosen: Expense[];
  select: (ids: string[]) => void;
  onInspect: (id: string) => void;
}) {
  const { request, refresh } = useLedger();
  const [mode, setMode] = useState("equal");
  const [suggestions, setSuggestions] = useState<CombinationSuggestion[]>([]);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const path = "/v1/groups/" + group.id;
  const active = group.members.filter(member => !member.removed);
  const first = chosen[0];
  const total = chosen.reduce((sum, entry) => sum + entry.amount, 0);
  const match = chosen.length === 1 ? suggestions.find(s => s.entryIDs.includes(first.id)) : undefined;
  useEffect(() => {
    let active = true;
    request<{ suggestions: CombinationSuggestion[] }>(path + "/combine-suggestions")
      .then(result => { if (active) setSuggestions(result.suggestions); }).catch(() => {});
    return () => { active = false; };
  }, [path, request]);

  function partAmount(raw: string) {
    if (mode === "equal") return 1;
    if (mode !== "adjustment") return minor(raw || "0");
    return raw.startsWith("-") ? -minor(raw.slice(1)) : minor(raw.replace(/^\+/, "") || "0");
  }

  return <div className="transaction-selection" role="group" aria-label="Selected transactions">
    <strong role="status">{chosen.length} selected · {moneyCompact(total, first.currency)}</strong>
    {match && <button type="button" className="btn btn-sm" onClick={() => select(match.entryIDs)}>Select {match.entryIDs.length} matching rides</button>}
    <button type="button" className="btn btn-sm btn-ghost" onClick={() => select([])}>Clear selection</button>
    <button type="button" className="btn btn-sm btn-primary" disabled={chosen.length < 2}
      onClick={() => dialog.current?.showModal()}>Combine…</button>
    <dialog ref={dialog} className="receipt-dialog expense-combinations" aria-labelledby="combine-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <header><h3 id="combine-title">Combine {chosen.length} expenses</h3></header>
      <Form label={`Combine ${moneyCompact(total, first.currency)}`} cancel={() => dialog.current?.close()} submit={async form => {
        const parts = active.filter(m => form.has("member-" + m.id)).map(m => ({
          memberID: m.id, amount: partAmount(value(form, "value-" + m.id)),
        }));
        setBusy(true);
        try {
          const result = await request<{ entryID: string }>(path + "/combine", {
            entryIDs: chosen.map(entry => entry.id), title: value(form, "title") || undefined, splitMode: mode, parts,
          });
          await refresh();
          select([]);
          onInspect(result.entryID);
        } finally { setBusy(false); }
      }}>
      <ul className="combine-review">{chosen.map(entry => <li key={entry.id}>
        <span>{entry.title}</span><strong>{moneyCompact(entry.amount, entry.currency)}</strong>
      </li>)}</ul>
      <label>Combined description <input type="text" name="title" maxLength={120} placeholder={first?.title} /></label>
      <div>Split method <Picker label="Split method" value={mode} onChange={setMode} options={[{ value: "equal", label: "Equally" }, { value: "exact", label: "Exact amounts" }, { value: "percent", label: "Percentages" }, { value: "shares", label: "Shares" }, { value: "adjustment", label: "Equal + adjustments" }]} /></div>
      <fieldset>
        <legend>Split among</legend>
        {active.map((member) => <div className="row" key={member.id}>
          <label><input name={"member-" + member.id} type="checkbox" defaultChecked /> {member.name}</label>
          {mode !== "equal" && <input type="text" name={"value-" + member.id} inputMode="decimal"
            aria-label={`${mode === "exact" ? "Amount" : mode === "percent" ? "Percentage" : mode === "adjustment" ? "Adjustment" : "Shares"} for ${member.name}`}
            defaultValue={mode === "shares" ? "1" : ""} key={mode} />}
        </div>)}
      </fieldset>
      <p className="muted">Paid amounts and receipt photos carry over. Item claims return when the originals are restored.</p>
      </Form>
    </dialog>
  </div>;
}
