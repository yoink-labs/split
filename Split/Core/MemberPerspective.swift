import Foundation

/// Group-wide perspective for viewing a group from a single member's POV.
/// Reuses `Ledger` balance/transfer logic and integer-cent math throughout.
enum MemberPerspective {
    struct Summary {
        var member: Person
        var paid: Int64
        var share: Int64
        var balancesByCurrency: [String: Int64]
        var owes: [Transfer]
        var owedBy: [Transfer]
        var categories: [CategoryTotal]
        var approximate: Bool
        var excludedCount: Int
        var spendingCount: Int
    }

    /// Active members plus removed members who still appear in the group's ledger.
    static func members(in group: ExpenseGroup, entries: [LedgerEntry]) -> [Person] {
        group.members.filter { member in
            member.removed != true || entries.contains { entry in
                entry.splits.contains { $0.memberID == member.id }
                    || entry.allPayers.contains { $0.memberID == member.id }
            }
        }
    }

    /// Matches the web's perspective filter: entries where this member paid or has a positive split.
    static func involves(_ entry: LedgerEntry, memberID: String) -> Bool {
        entry.allPayers.contains { $0.memberID == memberID && $0.amount > 0 }
            || entry.splits.contains { $0.memberID == memberID && $0.amount > 0 }
    }

    static func summarize(
        group: ExpenseGroup,
        entries: [LedgerEntry],
        member: Person,
        homeCurrency: String,
        project: (LedgerEntry) -> LedgerEntry?
    ) -> Summary {
        let currencies = Analytics.currencies(in: group, entries: entries)
        var balancesByCurrency: [String: Int64] = [:]
        var allTransfers: [Transfer] = []
        for currency in currencies {
            let values = Ledger.balances(entries, currency: currency)
            if let value = values[member.id], value != 0 {
                balancesByCurrency[currency] = value
            }
            let plan = group.simplify == false
                ? Ledger.directPlan(values, currency: currency)
                : Ledger.plan(values, currency: currency)
            allTransfers.append(contentsOf: plan)
        }

        let spending = entries.filter { $0.isSpending && involves($0, memberID: member.id) }
        var paid: Int64 = 0
        var share: Int64 = 0
        var excludedCount = 0
        var approximate = false
        var byCategory: [String: Int64] = [:]

        for entry in spending {
            guard let projected = project(entry) else {
                excludedCount += 1
                continue
            }
            if entry.currency != homeCurrency {
                approximate = true
            }
            paid += Ledger.paid(projected, by: member.id)
            let memberShare = Ledger.share(projected, of: member.id)
            share += memberShare
            if memberShare != 0 {
                byCategory[entry.category ?? "General", default: 0] += memberShare
            }
        }

        let categories = byCategory
            .map { CategoryTotal(category: $0.key, amount: $0.value) }
            .sorted { $0.amount == $1.amount ? $0.category < $1.category : $0.amount > $1.amount }

        return Summary(
            member: member,
            paid: paid,
            share: share,
            balancesByCurrency: balancesByCurrency,
            owes: allTransfers.filter { $0.from == member.id },
            owedBy: allTransfers.filter { $0.to == member.id },
            categories: categories,
            approximate: approximate,
            excludedCount: excludedCount,
            spendingCount: spending.count
        )
    }

    /// Concise per-row share annotation in the entry's recorded currency, e.g.
    /// "You paid $120.00 · your share $30.00" or "Alex’s share $30.00".
    static func rowShareSummary(entry: LedgerEntry, member: Person, isMe: Bool) -> String? {
        guard !entry.isSettlement else { return nil }
        let paid = entry.allPayers.filter { $0.memberID == member.id }.reduce(Int64(0)) { $0 + $1.amount }
        let share = entry.splits.filter { $0.memberID == member.id }.reduce(Int64(0)) { $0 + $1.amount }
        guard paid > 0 || share > 0 else { return nil }
        let fmt: (Int64) -> String = { Money.display($0, entry.currency) }

        // The view-as card already names the member, so rows stay short.
        let refund = entry.isRefund
        let paidWord = refund ? (isMe ? "You received" : "Received") : (isMe ? "You paid" : "Paid")
        let shareWord = refund ? "credit" : "share"
        let ownShare = isMe ? "your \(shareWord)" : shareWord
        if paid > 0 && share > 0 { return "\(paidWord) \(fmt(paid)) · \(ownShare) \(fmt(share))" }
        if paid > 0 { return refund ? "\(paidWord) \(fmt(paid))" : "\(paidWord) \(fmt(paid)) · not in split" }
        return "\(ownShare.prefix(1).uppercased())\(ownShare.dropFirst()) \(fmt(share))"
    }
}
