extension GroupSummaryPDF {
    enum HistoryOrder: String, CaseIterable {
        case share = "Your share, highest first"
        case total = "Total cost, highest first"
        case newest = "Newest first"
        case oldest = "Oldest first"
    }

    struct Sections {
        var totals = true
        var balances = true
        var history = true
        var categories = false
        var months = false
        var people = false
        /// Who consumed what: receipt items with their tax and tip, and every other expense as one line.
        var consumption = true
        var includeAll = false
        var historyOrder: HistoryOrder = .share

        var isEmpty: Bool { !(totals || balances || history || categories || months || people || consumption) }
    }

    /// Whether the member paid, shares in or received this entry.
    static func involves(_ entry: LedgerEntry, _ memberID: String) -> Bool {
        entry.allPayers.contains { $0.memberID == memberID } || entry.splits.contains { $0.memberID == memberID }
    }

    typealias HistoryRow = (recorded: LedgerEntry, preferred: LedgerEntry?)

    static func personalHistory(_ rows: [HistoryRow], memberID: String, sections: Sections) -> [HistoryRow] {
        var history = rows
        if !sections.includeAll { history.removeAll { !involves($0.recorded, memberID) } }
        switch sections.historyOrder {
        case .oldest: break
        case .newest: history.reverse()
        case .share, .total:
            // Stable ties retain oldest-first order. Never compare unconverted currencies.
            let byShare = sections.historyOrder == .share
            history = history.map { row in
                let entry = row.preferred ?? row.recorded
                let share = entry.splits.filter { $0.memberID == memberID }.reduce(Int64(0)) { $0 + $1.amount }
                let cost = byShare ? entry.sign * share : entry.signedAmount
                let currency = row.preferred == nil ? entry.currency : ""
                return (row: row, payment: entry.isSettlement, currency: currency, cost: cost)
            }.sorted { lhs, rhs in
                if lhs.payment != rhs.payment { return !lhs.payment }
                if lhs.currency != rhs.currency { return lhs.currency < rhs.currency }
                return lhs.cost > rhs.cost
            }.map { $0.row }
        }
        return history
    }
}
