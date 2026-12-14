import { Link } from "react-router-dom";
import { nightRate } from "../../worker/src/ledger";
import { entryPayers, memberName, memberPath, moneyCompact, type Expense, type Group } from "./data";
import { entryIsEstimated, useHomeMoney } from "./homeMoney";
import { Avatar } from "./ui";

const splitLabels = {
  equal: "Split equally", exact: "Exact amounts", percent: "Split by percentage",
  shares: "Split by shares", adjustment: "Adjusted shares", nights: "Split by nights",
};

export function EntryPeople({ g, entry, onClose }: { g: Group; entry: Expense; onClose: () => void }) {
  const homeMoney = useHomeMoney();
  function person(id: string) {
    const member = g.members.find(m => m.id === id);
    return <Link className="entry-person" to={memberPath(g, id)} onClick={onClose}>
      <Avatar name={member?.name ?? "?"} avatarURL={member?.avatarURL} size={26} />
      <strong>{memberName(g, id)}</strong>
    </Link>;
  }
  if (entry.kind === "settlement") return <div className="panel">
    <div className="row"><span className="muted">From</span>{person(entry.paidBy)}</div>
    <div className="row"><span className="muted">To</span>{person(entry.splits[0].memberID)}</div>
  </div>;

  const refund = entry.kind === "refund";
  const nights = entry.splits.some(split => split.nights !== undefined);
  const label = refund ? "Credit breakdown" : entry.bill ? "Split by item" : nights ? splitLabels.nights : splitLabels[entry.splitMode];
  const projected = homeMoney.project(entry);
  const amounts = projected ?? entry;
  const paid = new Map(entryPayers(amounts).map(part => [part.memberID, part.amount]));
  const shares = new Map(amounts.splits.map(part => [part.memberID, part]));
  const members = new Set([...paid.keys(), ...shares.keys()]);
  const format = (amount?: number) => amount === undefined ? "—" : projected
    ? homeMoney.format(amount, entryIsEstimated(entry, homeMoney.home)) : moneyCompact(amount, entry.currency);

  return <section>
    <h4 className="drawer-section-title">{label}</h4>
    {entry.spread && <p className="muted">First day {entry.spread.start} · End date {entry.spread.end} (excluded)</p>}
    <div className="panel entry-breakdown">
      <table aria-label={label}>
        <thead><tr>
          <th scope="col">Person</th>
          <th scope="col">{refund ? "Received" : "Paid"}</th>
          <th scope="col">{refund ? "Credit" : "Share"}</th>
        </tr></thead>
        {[...members].map(id => {
          const share = shares.get(id);
          return <tbody key={id}>
            <tr>
              <th scope="row">{person(id)}</th>
              <td className="num">{format(paid.get(id))}</td>
              <td className="num">{format(share?.amount)}</td>
            </tr>
            {share?.nights !== undefined && <tr><td colSpan={3} className="muted entry-stay">
              {share.stay && `${share.stay.start} to ${share.stay.end} · `}
              {share.nights} {entry.nightPrices ? (share.nights === 1 ? "night" : "nights")
                : `× ${moneyCompact(nightRate(entry), entry.currency)}/night`}
            </td></tr>}
          </tbody>;
        })}
      </table>
    </div>
  </section>;
}
