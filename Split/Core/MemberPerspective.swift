import Foundation

/// Group-wide perspective for viewing a group from a single member's POV.
/// Reuses `Ledger` balance/transfer logic and integer-cent math throughout.
enum MemberPerspective {
    struct Summary {
        var member: Person
        /// Paid, share and categories come from the shared analytics report, in home cents.
        var report: SpendAnalytics.Report
        var balancesByCurrency: [String: Int64]
        var owes: [Transfer]
        var owedBy: [Transfer]

        var paid: Int64 { report.people.first?.paid ?? 0 }
        var share: Int64 { report.people.first?.share ?? 0 }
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
        var balancesByCurrency: [String: Int64] = [:]
        for currency in Analytics.currencies(in: group, entries: entries) {
            if let value = Ledger.balances(entries, currency: currency)[member.id], value != 0 {
                balancesByCurrency[currency] = value
            }
        }
        let transfers = group.settlePlan(entries)
        let report = SpendAnalytics.analyze(
            entries, project: project, home: homeCurrency,
            filter: .init(person: member.id), people: [member.id]
        )
        return Summary(
            member: member,
            report: report,
            balancesByCurrency: balancesByCurrency,
            owes: transfers.filter { $0.from == member.id },
            owedBy: transfers.filter { $0.to == member.id }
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

extension ExpenseGroup {
    /// The group's settle-up transfers in every currency, simplified unless the group turned that off.
    func settlePlan(_ entries: [LedgerEntry]) -> [Transfer] {
        Analytics.currencies(in: self, entries: entries).flatMap { currency in
            let values = Ledger.balances(entries, currency: currency)
            return simplify == false ? Ledger.directPlan(values, currency: currency) : Ledger.plan(values, currency: currency)
        }
    }
}
