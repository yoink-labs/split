import Foundation

/// One person's line on a handled expense with recorded amounts.
struct HandledProgress: Identifiable, Equatable {
    let memberID: String
    /// What they already paid toward the expense outside Split.
    let alreadyPaid: Int64
    /// Their share of the expense as it stands now.
    let share: Int64
    /// Positive: they still owe this. Negative: they get it back. Equals the expense's effect on their balance.
    var difference: Int64 { share - alreadyPaid }
    var id: String { memberID }
}

extension Ledger {
    /// Per person: already paid, current share and the difference, in the settlement currency.
    /// Nil unless the expense has recorded amounts. A reopened expense keeps them unused;
    /// pass `assumingHandled` to see them as they will apply when it is marked handled again.
    static func handledProgress(_ entry: LedgerEntry, assumingHandled: Bool = false) -> [HandledProgress]? {
        guard let baseline = entry.handledBaseline, entry.isHandled || assumingHandled else { return nil }
        let settled = entry.settling
        var seen = Set<String>()
        let ids = (settled.splits.map(\.memberID) + settled.allPayers.map(\.memberID) + baseline.flatMap { [$0.debtor, $0.creditor] })
            .filter { seen.insert($0).inserted }
        return ids.map { id in
            var paid = settled.allPayers.filter { $0.memberID == id }.reduce(0) { $0 + $1.amount }
            for line in baseline where line.currency == settled.currency {
                if line.debtor == id { paid += line.amount }
                if line.creditor == id { paid -= line.amount }
            }
            let share = settled.splits.filter { $0.memberID == id }.reduce(0) { $0 + $1.amount }
            return HandledProgress(memberID: id, alreadyPaid: paid, share: share)
        }
    }

    /// Transfer lines for "what each person already paid", matching the Worker's rule: with one
    /// payer, everyone else's amount is what they sent that payer, who covers the rest; when a
    /// payer is listed or several people paid, the amounts must add up to the total.
    static func baseline(for entry: LedgerEntry, paid: [String: Int64]) throws -> [HandledAmount] {
        let settled = entry.settling
        let payers = settled.allPayers
        guard !paid.isEmpty, paid.values.allSatisfy({ $0 >= 0 }) else {
            throw LedgerError.invalid("Enter what each person already paid.")
        }
        var amounts = paid
        let sum = paid.values.reduce(0, +)
        if payers.count > 1 || payers.contains(where: { paid[$0.memberID] != nil }) {
            guard sum == settled.amount else {
                throw LedgerError.invalid("The amounts already paid must add up to \(Money.display(settled.amount, settled.currency)).")
            }
        } else if let payer = payers.first {
            guard sum <= settled.amount else { throw LedgerError.invalid("The amounts already paid cannot be more than the total.") }
            amounts[payer.memberID] = settled.amount - sum
        }
        var balance: [String: Int64] = [:]
        for payer in payers { balance[payer.memberID, default: 0] += payer.amount }
        for (id, amount) in amounts { balance[id, default: 0] -= amount }
        return plan(balance, currency: settled.currency).map {
            HandledAmount(debtor: $0.from, creditor: $0.to, currency: $0.currency, amount: $0.amount)
        }
    }
}
