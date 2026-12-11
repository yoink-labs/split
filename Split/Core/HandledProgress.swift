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

    /// "Owes $1.00", "Gets back $1.00" or "Settled"; `isMe` switches to "Owe" and "Get back".
    func differenceText(currency: String, isMe: Bool) -> String {
        if difference > 0 { return "\(isMe ? "Owe" : "Owes") \(Money.display(difference, currency))" }
        if difference < 0 { return "\(isMe ? "Get" : "Gets") back \(Money.display(-difference, currency))" }
        return "Settled"
    }
}

extension Ledger {
    /// Per person: already paid, current share and the difference, in the settlement currency.
    /// Nil unless the expense is handled and has recorded amounts.
    static func handledProgress(_ entry: LedgerEntry) -> [HandledProgress]? {
        guard entry.isHandled, let baseline = entry.handledBaseline else { return nil }
        let settled = entry.settling
        return distinct(settled.splits.map(\.memberID) + settled.allPayers.map(\.memberID) + baseline.flatMap { [$0.debtor, $0.creditor] })
            .map { id in
                let share = Ledger.share(settled, of: id)
                return HandledProgress(memberID: id, alreadyPaid: share + Ledger.net(settled, for: id), share: share)
            }
    }

    /// What the "already paid" step starts from: the amounts on record (also the ones a reopened
    /// expense kept), or each person's current share when there are none or they no longer fit.
    static func paidStartingAmounts(_ entry: LedgerEntry) -> [(id: String, amount: Int64)] {
        var assumed = entry
        assumed.handled = true
        if let recorded = handledProgress(assumed), recorded.allSatisfy({ $0.alreadyPaid >= 0 }) {
            return recorded.map { ($0.memberID, $0.alreadyPaid) }
        }
        let settled = entry.settling
        return distinct(settled.allPayers.map(\.memberID) + settled.splits.map(\.memberID)).map { ($0, Ledger.share(settled, of: $0)) }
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
        return lines(plan(balance, currency: settled.currency))
    }

    /// The baseline to store for these amounts. Paying exactly the current shares stores none:
    /// that is what a handled expense already means.
    static func recordedBaseline(for entry: LedgerEntry, paid: [String: Int64]) throws -> [HandledAmount]? {
        let baseline = try baseline(for: entry, paid: paid)
        var open = entry
        open.handled = nil
        open.handledBaseline = nil
        return baseline == lines(simplify([open], currency: entry.settling.currency)) ? nil : baseline
    }

    private static func lines(_ transfers: [Transfer]) -> [HandledAmount] {
        transfers.map { HandledAmount(debtor: $0.from, creditor: $0.to, currency: $0.currency, amount: $0.amount) }
    }

    private static func distinct(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { seen.insert($0).inserted }
    }
}

/// How a handled expense sits against balances.
enum HandledStatus: Equatable {
    /// Paid outside Split: it no longer changes anyone's balance.
    case resolved
    /// Handled, but what people already paid differs from their shares, so the difference still counts.
    case differenceOpen

    /// Short label for lists: "Resolved" or "Handled · difference open".
    var title: String {
        switch self {
        case .resolved: "Resolved"
        case .differenceOpen: "Handled · difference open"
        }
    }

    /// Longer label for reports.
    var detail: String {
        switch self {
        case .resolved: "Resolved: handled outside Split, not in balances"
        case .differenceOpen: "Handled outside Split: only the difference from what was already paid counts in balances"
        }
    }
}

extension Ledger {
    /// Nil unless the expense is handled.
    static func handledStatus(_ entry: LedgerEntry) -> HandledStatus? {
        guard entry.isHandled else { return nil }
        return handledProgress(entry)?.contains { $0.difference != 0 } == true ? .differenceOpen : .resolved
    }
}
