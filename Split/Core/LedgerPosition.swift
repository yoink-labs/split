import Foundation

/// Where one member stands on one ledger entry: the web ledger's `position()`.
/// Refunds count the other way. Handled expenses and payments count as involvement but not as money owed.
struct LedgerPosition: Equatable {
    var involved: Bool
    /// Paid minus share, in the settlement currency. Negative means they owe.
    var net: Int64
    var currency: String

    init(_ entry: LedgerEntry, memberID: String?) {
        let involved = memberID.map { id in entry.allPayers.contains { $0.memberID == id } || entry.splits.contains { $0.memberID == id } || entry.effectiveHandledAmounts.contains { $0.debtor == id || $0.creditor == id } } ?? false
        self.involved = involved
        guard involved, let memberID, !entry.isSettlement else {
            net = 0
            currency = entry.currency
            return
        }
        let settled = entry.settling
        // Ledger.paid and Ledger.share already flip refunds, like the web's sign(entry).
        net = Ledger.net(settled, for: memberID)
        currency = settled.currency
    }
}
