import Foundation

struct Person: Codable, Identifiable, Equatable {
    var id: String = UUID().uuidString
    var groupID: String
    var userID: String?
    var name: String
    var email: String?
    var phone: String?
    /// "preset:<colour>", an https URL or a small data: image; nil shows initials.
    var avatarURL: String?
    var payment:[String:String]?
    var paymentMethods: [PaymentMethod]?
    var paymentOverride: [PaymentMethod]?
    var availablePaymentMethods: [PaymentMethod] {
        guard removed != true else { return [] }
        return paymentMethods ?? (payment ?? [:]).sorted { $0.key < $1.key }.map { PaymentMethod(platform: $0.key, handle: $0.value) }
    }
    var removed: Bool?

    /// True when this member is the signed-in account.
    func isUser(_ userID: String?) -> Bool { self.userID != nil && self.userID == userID }
}
struct ExpenseGroup: Codable, Identifiable, Equatable {
    var id: String = UUID().uuidString
    var name: String
    var kind: String
    var currency: String
    var createdAt: String = ISO8601DateFormatter().string(from: Date())
    var defaultWeights:[String:Int]?
    var members: [Person]
    var simplify: Bool? = nil
    var archived: Bool? = nil
    var description: String?
    var startDate: String?
    var endDate: String?
    var tripRates: [String: Int64]?
    var categories: [GroupCategory]?
    var canDelete: Bool?
    var isCreator: Bool?
    var symbol: String { kind == "trip" ? "airplane" : kind == "home" ? "house.fill" : "person.2.fill" }
    var isFriend: Bool { kind == "friend" }

    mutating func setMetadata(description: String, start: Date?, end: Date?) throws {
        let text = description.trimmingCharacters(in: .whitespacesAndNewlines)
        let startDay = start.map(Exchange.localDay)
        let endDay = end.map(Exchange.localDay)
        guard text.utf16.count <= 400 else { throw LedgerError.invalid("Keep the description under 400 characters.") }
        if let startDay, let endDay, endDay < startDay {
            throw LedgerError.invalid("End date must be on or after the start date.")
        }
        self.description = text.isEmpty ? nil : text
        startDate = startDay
        endDate = endDay
    }
}
extension ExpenseGroup {
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        name = try values.decode(String.self, forKey: .name)
        currency = try values.decode(String.self, forKey: .currency)
        createdAt = try values.decode(String.self, forKey: .createdAt)
        members = try values.decode([Person].self, forKey: .members)
        defaultWeights = try values.decodeIfPresent([String: Int].self, forKey: .defaultWeights)
        simplify = try values.decodeIfPresent(Bool.self, forKey: .simplify)
        archived = try values.decodeIfPresent(Bool.self, forKey: .archived)
        description = try values.decodeIfPresent(String.self, forKey: .description)
        startDate = try values.decodeIfPresent(String.self, forKey: .startDate)
        endDate = try values.decodeIfPresent(String.self, forKey: .endDate)
        tripRates = try values.decodeIfPresent([String: Int64].self, forKey: .tripRates)
        categories = try values.decodeIfPresent([GroupCategory].self, forKey: .categories)
        canDelete = try values.decodeIfPresent(Bool.self, forKey: .canDelete)
        isCreator = try values.decodeIfPresent(Bool.self, forKey: .isCreator)
        let storedKind = try values.decodeIfPresent(String.self, forKey: .kind)
        kind = if let storedKind, !storedKind.isEmpty { storedKind }
            else { startDate != nil || endDate != nil ? "trip" : "home" }
    }
}

struct Portion: Codable, Equatable { var memberID: String; var amount: Int64; var nights: Int? = nil; var stay: ExpenseSpread? = nil }
struct Payer: Codable, Equatable, Identifiable {
    var memberID: String
    var amount: Int64
    var id: String { memberID }
}
struct EntryComment: Codable, Identifiable, Equatable {
    var id: String
    var entryID: String
    var authorUserID: String
    var authorName: String
    var body: String
    var createdAt: String
    var mine: Bool
    var disputeAction: String?
}
enum SplitMode: String, Codable, CaseIterable {
    case equal, exact, percent, shares, adjustment, nights
    var title: String { switch self { case .equal: "Equally"; case .exact: "Amounts"; case .percent: "Percent"; case .shares: "Shares"; case .nights: "Nights"; case .adjustment: "Adjustment" } }
    var shortTitle: String { switch self { case .equal: "Equally"; case .exact: "Unequally"; case .percent: "Percent"; case .shares: "Shares"; case .nights: "Nights"; case .adjustment: "Adjust" } }
    var detail: String {
        switch self {
        case .equal: "Everyone in the split pays the same amount."
        case .exact: "Type each person’s exact share. The shares must add up to the total."
        case .percent: "Give each person a percentage. Percentages must add up to 100%."
        case .nights: "Enter how many nights each person stayed."
        case .shares: "Use relative weights, like 2 shares for a couple and 1 for one person."
        case .adjustment: "Start from an equal split, then add or subtract an amount for each person."
        }
    }
}
struct HandledAmount: Codable, Equatable {
    let debtor: String
    let creditor: String
    let currency: String
    let amount: Int64
}

struct LedgerEntry: Codable, Identifiable, Equatable {
    var id: String = UUID().uuidString
    var groupID: String
    var title: String
    var amount: Int64
    var currency: String
    var paidBy: String
    var splits: [Portion]
    var exchange:Exchange?
    var category: String?
    var bill: ReceiptBill?
    var receiptIDs: [String]?
    var kind: String = "expense"
    var editable: Bool?
    var recurrence:String?
    var splitMode: SplitMode = .equal
    var createdAt: String = ISO8601DateFormatter().string(from: Date())
    var payers: [Payer]? = nil
    var notes: String? = nil
    var commentCount: Int? = nil
    var likeCount: Int? = nil
    var likedByMe: Bool? = nil
    var handled: Bool? = nil
    var handledAmounts: [HandledAmount]? = nil
    var handledBaseline: [HandledAmount]? = nil
    var nightPrices: [String: Int64]? = nil
    var effectiveHandledAmounts: [HandledAmount] {
        (handledAmounts ?? []) + (isHandled ? handledBaseline ?? [] : [])
    }
    /// The original expense a refund gives money back for. Absent for standalone credits.
    var refundOf: String? = nil
    /// Receipt item IDs of the original's bill that this refund gives back, each exactly once.
    var refundItems: [String]? = nil
    /// Pending entries count toward balances by default but may still change.
    var pending: Bool? = nil
    var pendingNote: String? = nil
    var combinedCount: Int? = nil
    var paymentStatus: String? = nil
    var reportedAt: String? = nil
    var reporterMemberID: String? = nil
    var paymentReceiptStatus: String? {
        switch paymentStatus {
        case "pending": "Awaiting approval"
        case "approved": "Approved"
        default: nil
        }
    }
    var phase: TripPhase? = nil
    var spread: ExpenseSpread? = nil
    var usesNights: Bool { splits.contains { $0.nights != nil } }
    var nightRate: Int64 {
        let nights = splits.reduce(Int64(0)) { $0 + Int64($1.nights ?? 0) }
        return nights > 0 ? (amount + nights / 2) / nights : 0
    }
    /// Payers in canonical form. Older entries paid by one person.
    var allPayers: [Payer] {
        if let payers, !payers.isEmpty { return payers }
        return [Payer(memberID: paidBy, amount: amount)]
    }
    func payerSummary(name: (String) -> String) -> String {
        let names = allPayers.map { name($0.memberID) }
        if names.count > 2 { return "\(names[0]) + \(names.count - 1) others" }
        return names.formatted(.list(type: .and))
    }
    var isSettlement: Bool { kind == "settlement" }
    var isHandled: Bool { handled == true }
    /// A refund or credit: `paidBy` received the money back and `splits` are each person's credit.
    var isRefund: Bool { kind == "refund" }
    var isPending: Bool { pending == true }
    /// Expenses and refunds both count toward spending; refunds subtract.
    var isSpending: Bool { kind == "expense" || kind == "refund" }
    /// −1 for refunds, the mirror image of an expense; +1 otherwise.
    var sign: Int64 { isRefund ? -1 : 1 }
    var signedAmount: Int64 { sign * amount }
    var hasReceipt: Bool { bill != nil || receiptIDs?.isEmpty == false }
    var openPurchaseCount: Int { bill?.closed == false ? bill?.openCount ?? 0 : 0 }
    var day: String { String(createdAt.prefix(10)) }
}
struct Transfer: Identifiable {
    var from: String; var to: String; var amount: Int64; var currency: String
    var id: String { from + to + currency }
}
struct Snapshot: Codable, Equatable {
    var disputes: [OpenDispute]?
    var groups: [ExpenseGroup] = []
    var entries: [LedgerEntry] = []
    var settlementRequests: [LedgerEntry]?
    var paymentMethods: [PaymentMethod]?
    var sharePaymentWithFriends: Bool?
    /// Pending invitations to groups this account has not joined yet.
    var invitationCount: Int?
    /// Whether people search can find this account. The server default is true.
    var discoverable: Bool?
    /// This account's avatar, for when it belongs to no group yet.
    var avatarURL: String?
}

enum SettlementResponse: String {
    case approve, decline
}
struct OutboxItem: Codable, Identifiable {
    var id: String
    var path: String
    var body: Data
}
struct DiskState: Codable {
    var snapshot = Snapshot()
    var outbox: [OutboxItem] = []
    var receiptDrafts: [ReceiptDraft]?
    var unsentPayments: [LedgerEntry]?

    mutating func migrateQueuedPayments(userID: String) -> Bool {
        var migrated = Set<String>()
        var unsent = unsentPayments ?? []
        let groups = snapshot.groups
        outbox = outbox.compactMap { item in
            guard item.path == "/v1/entries",
                  let payment = try? JSONDecoder().decode(LedgerEntry.self, from: item.body),
                  payment.isSettlement else { return item }
            migrated.insert(item.id)
            let payer = groups.first { $0.id == payment.groupID }?.members.first { $0.id == payment.paidBy }
            if payer?.userID == userID && payer?.removed != true {
                return OutboxItem(id: item.id, path: "/v1/settlements", body: item.body)
            }
            unsent.append(payment)
            return nil
        }
        guard !migrated.isEmpty else { return false }
        snapshot.entries.removeAll { migrated.contains($0.id) }
        unsentPayments = unsent.isEmpty ? nil : unsent
        return true
    }
}

enum LedgerError: LocalizedError {
    case invalid(String)
    var errorDescription: String? { if case .invalid(let message) = self { return message }; return nil }
}
enum Money {
    static let currencies = """
    AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF
    BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CMD CNH
    CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD
    FKP GBP GEL GGP GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR
    ILS IMP INR IQD IRR ISK JEP JMD JOD JPY KES KGS KHR KMF KPW
    KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK
    MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD
    OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD
    SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS
    TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV
    WST XAF XCD XCG XDR XOF XPF YER ZAR ZMW ZWG
    """.split(whereSeparator: \.isWhitespace).map(String.init)
    static let maxAmount: Int64 = 100_000_000_000
    /// Accept the user's decimal separator, with no ambiguous grouping separators.
    static func parse(_ text: String) -> Int64? {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",", with: ".")
        guard clean.range(of: #"^\d{1,10}(\.\d{0,2})?$"#, options: .regularExpression) != nil,
              let number = Decimal(string: clean, locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        let minor = NSDecimalNumber(decimal: number * 100).int64Value
        return minor <= maxAmount ? minor : nil
    }
    /// Parses a signed decimal, used by the adjustment split mode.
    static func parseSigned(_ text: String) -> Int64? {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: ",", with: ".")
        guard clean.range(of: #"^-?\d{1,10}(\.\d{0,2})?$"#, options: .regularExpression) != nil,
              let number = Decimal(string: clean, locale: Locale(identifier: "en_US_POSIX")) else { return nil }
        let minor = NSDecimalNumber(decimal: number * 100).int64Value
        return abs(minor) <= maxAmount ? minor : nil
    }
    static func text(_ minor: Int64, _ currency: String) -> String {
        let formatter = NumberFormatter(); formatter.numberStyle = .currency
        formatter.currencyCode = currency; formatter.currencySymbol = currency + " "
        formatter.minimumFractionDigits = 2; formatter.maximumFractionDigits = 2
        return formatter.string(from: NSDecimalNumber(decimal: Decimal(minor) / 100)) ?? "\(currency) 0.00"
    }
    /// On-screen form with the currency's symbol ("$1,698.13", "R$ 40.00").
    /// Exports and shared text keep `text`, which always names the code.
    static func display(_ minor: Int64, _ currency: String) -> String {
        let formatter = NumberFormatter(); formatter.numberStyle = .currency
        formatter.locale = Locale(identifier: "en_US"); formatter.currencyCode = currency
        let symbol = formatter.currencySymbol ?? currency
        formatter.currencySymbol = symbol.count > 1 && !symbol.hasSuffix("$") ? symbol + " " : symbol
        formatter.minimumFractionDigits = 2; formatter.maximumFractionDigits = 2
        formatter.negativePrefix = "−" + (formatter.currencySymbol ?? "")
        return formatter.string(from: NSDecimalNumber(decimal: Decimal(minor) / 100)) ?? text(minor, currency)
    }
    static func display(_ minor: Int64, _ currency: String, signed: Bool) -> String {
        guard signed, minor != 0 else { return display(minor, currency) }
        return (minor > 0 ? "+" : "−") + display(abs(minor), currency)
    }
    static func text(_ minor: Int64, _ currency: String, signed: Bool) -> String {
        guard signed, minor != 0 else { return text(minor, currency) }
        return (minor > 0 ? "+" : "−") + text(abs(minor), currency)
    }
    static func input(_ minor: Int64) -> String {
        let cents = minor.magnitude % 100
        return (minor < 0 ? "-" : "") + "\(minor.magnitude / 100)." + (cents < 10 ? "0" : "") + String(cents)
    }
    static func compactInput(_ minor: Int64) -> String {
        let value = Double(minor) / 100
        if abs(value) >= 1_000 { return String(format: "%.0f", value) }
        return String(format: "%.2f", value)
    }
}
enum Ledger {
    /// Largest-remainder allocation preserves every cent and resolves ties in input order.
    static func allocate(total: Int64, weights: [Int64], maximumTotal: Int64 = Money.maxAmount, maximumWeights: Int = 50) throws -> [Int64] {
        guard total > 0, total <= maximumTotal, !weights.isEmpty, weights.count <= maximumWeights,
              weights.allSatisfy({ $0 >= 0 && $0 <= Money.maxAmount }), weights.contains(where: { $0 > 0 }) else { throw LedgerError.invalid("Enter a positive amount and at least one participant.") }
        // Products can exceed Int64. Compare exact remainders so repeating
        // fractions tie in input order, as they do on the Worker.
        let sum = weights.reduce(0, +)
        let parts = weights.map { sum.dividingFullWidth(total.multipliedFullWidth(by: $0)) }
        var amounts = parts.map(\.quotient)
        let order = parts.indices.sorted { a, b in
            let left = parts[a].remainder, right = parts[b].remainder
            return left == right ? a < b : left > right
        }
        let remainder = Int(total - amounts.reduce(0,+))
        guard remainder >= 0, remainder <= order.count else { throw LedgerError.invalid("Could not calculate this split.") }
        for i in 0..<remainder { amounts[order[i]] += 1 }
        return amounts
    }
    static func split(total: Int64, people: [String], mode: SplitMode, values: [String: String]) throws -> [Portion] {
        guard !people.isEmpty, Set(people).count == people.count, total > 0, total <= Money.maxAmount else { throw LedgerError.invalid("Choose participants and a valid amount.") }
        if mode == .nights {
            let nights = try people.map { id in
                guard let count = Int(values[id] ?? ""), (1...366).contains(count) else {
                    throw LedgerError.invalid("Enter a whole number from 1 to 366 for each person’s nights.")
                }
                return count
            }
            let amounts = try allocate(total: total, weights: nights.map(Int64.init))
            return people.indices.map { Portion(memberID: people[$0], amount: amounts[$0], nights: nights[$0]) }
        }
        let amounts: [Int64]
        if mode == .equal { amounts = try allocate(total: total, weights: people.map { _ in 1 }) }
        else if mode == .adjustment {
            var base = try allocate(total: total, weights: people.map { _ in 1 })
            let deltas = try people.map { id -> Int64 in
                let raw = values[id] ?? ""
                if raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return 0 }
                guard let value = Money.parseSigned(raw) else { throw LedgerError.invalid("Use a signed number with up to two decimal places for each adjustment.") }
                return value
            }
            guard deltas.reduce(0,+) == 0 else { throw LedgerError.invalid("Adjustments must add up to zero.") }
            for index in base.indices {
                base[index] += deltas[index]
                guard base[index] >= 0 else { throw LedgerError.invalid("An adjustment cannot take a share below zero.") }
            }
            guard base.reduce(0,+) == total else { throw LedgerError.invalid("Check the adjustments.") }
            amounts = base
        } else {
            let inputs = try people.map { id -> Int64 in
                guard let value = Money.parse(values[id] ?? "0") else { throw LedgerError.invalid("Use a number with up to two decimal places for each person.") }; return value
            }
            if mode == .exact {
                guard inputs.reduce(0,+) == total else { throw LedgerError.invalid("Individual amounts must add up to \(Money.input(total)).") }; amounts = inputs
            } else {
                if mode == .percent && inputs.reduce(0,+) != 10_000 { throw LedgerError.invalid("Percentages must add up to 100%.") }
                amounts = try allocate(total: total, weights: inputs)
            }
        }
        return zip(people, amounts).map { Portion(memberID: $0, amount: $1) }
    }
    /// Net balance per member. Pending entries count by default (their money already moved);
    /// pass `includePending: false` for the confirmed-only view.
    static func balances(_ entries: [LedgerEntry], currency: String, includePending: Bool = true) -> [String:Int64] {
        var values: [String:Int64] = [:]
        for entry in entries where (!entry.isHandled || entry.handledBaseline != nil) && (includePending || !entry.isPending) {
            let e = entry.settling
            guard e.currency == currency else { continue }
            for payer in e.allPayers { values[payer.memberID, default: 0] += e.sign * payer.amount }
            for s in e.splits { values[s.memberID, default: 0] -= e.sign * s.amount }
            for line in e.effectiveHandledAmounts where line.currency == currency {
                values[line.debtor, default: 0] += line.amount
                values[line.creditor, default: 0] -= line.amount
            }
        }
        return values
    }
    /// Signed: a refund's receiver has paid −amount, and each credit is a negative share.
    static func paid(_ entry: LedgerEntry, by memberID: String) -> Int64 {
        entry.sign * entry.allPayers.filter { $0.memberID == memberID }.reduce(0) { $0 + $1.amount }
    }
    static func share(_ entry: LedgerEntry, of memberID: String) -> Int64 {
        entry.sign * entry.splits.filter { $0.memberID == memberID }.reduce(0) { $0 + $1.amount }
    }
    /// Entries in a currency that are still pending and would change balances.
    static func pendingEntries(_ entries: [LedgerEntry], currency: String) -> [LedgerEntry] {
        entries.filter { $0.isPending && !$0.isHandled && $0.settling.currency == currency }
    }
    static func net(_ entry: LedgerEntry, for memberID: String) -> Int64 {
        guard !entry.isHandled || entry.handledBaseline != nil else { return 0 }
        var amount = paid(entry, by: memberID) - share(entry, of: memberID)
        for line in entry.effectiveHandledAmounts where line.currency == entry.currency {
            if line.debtor == memberID { amount += line.amount }
            if line.creditor == memberID { amount -= line.amount }
        }
        return amount
    }
    static func simplify(_ entries: [LedgerEntry], currency: String) -> [Transfer] {
        plan(balances(entries,currency:currency),currency:currency)
    }
}
