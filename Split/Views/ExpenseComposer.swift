import SwiftUI
import Foundation

/// The full Splitwise-style expense composer: amount and currency, multiple
/// payers, five split modes, categories, notes, receipts and repeat schedules.
struct AddExpenseView: View {
    var group: ExpenseGroup
    var original: LedgerEntry? = nil
    var resolvingDispute = false
    @State private var disputeReply = ""
    @State private var nightPrices = ""
    @State private var lodgingReview: ExpenseStore.ExpenseEditPreview?
    @State private var showsLodgingReview = false
    var draft: ReceiptDraft? = nil
    var onSaved: (() -> Void)? = nil

    @EnvironmentObject var store: ExpenseStore
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) var dismiss

    @State private var initialized = false
    @State private var entryID = UUID().uuidString
    @State private var title = ""
    @State private var amount = ""
    @State private var currency = ""
    @State private var purchaseDate = Date()
    @State private var category = ""
    @State private var categorySearch = ""
    @State private var showCategories = false
    @State private var addingCategory = false
    @State private var savingCategory = false
    @State private var newCategory = ""
    @State private var categoryError: String?
    @State private var phase: TripPhase?
    /// Set while the category came from a recognised merchant rather than the user.
    @State private var autoCategory = false
    @State private var notes = ""
    @State private var handled = false
    @State private var pending = false
    @State private var pendingNote = ""
    @State private var reason = ""
    @State private var payers: [Payer] = []
    @State private var payerText: [String: String] = [:]
    @State private var stays: [String: ExpenseSpread] = [:]
    @State private var spreading = false
    @State private var spreadStart = Date()
    @State private var spreadEnd = Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()
    @State private var mode: SplitMode = .equal
    @State private var selected = Set<String>()
    @State private var values: [String: String] = [:]
    @State private var bill = ReceiptBill()
    @State private var photos: [ReceiptPhoto] = []
    @State private var itemized = false
    @State private var reading = false
    @State private var draftScanNote: String?
    @State private var rateText = ""
    @State private var chargedText = ""
    @State private var manualRate = false
    @State private var quote: Exchange?
    @State private var rateError: String?
    @State private var quoteIsCached = false
    @State private var showConverter = false
    @EnvironmentObject private var fx: FXStore
    @State private var recurrence = "off"
    @State private var repeatWorking = false
    @State private var saving = false
    @State private var addingMember = false
    @State private var error: String?
    @FocusState private var amountFocused: Bool
    @State private var width: CGFloat = 0

    private var current: ExpenseGroup { store.group(group.id) ?? group }
    private var availableMembers: [Person] {
        let historical = Set((original?.allPayers.map(\.memberID) ?? []) + (original?.splits.map(\.memberID) ?? []))
        return current.members.filter { $0.removed != true || historical.contains($0.id) }
    }
    private var payersInMenu: [Person] {
        availableMembers.sorted { left, right in
            let leftIsMe = left.userID == session.userID
            let rightIsMe = right.userID == session.userID
            return leftIsMe == rightIsMe ? left.name.localizedStandardCompare(right.name) == .orderedAscending : leftIsMe
        }
    }
    private var hasDispute: Bool { store.state.snapshot.disputes?.contains { $0.entryID == original?.id } == true }
    private var canSetPending: Bool {
        guard let original else { return true }
        guard !hasDispute else { return false }
        return original.editable == true || original.allPayers.contains { payer in
            current.members.contains { $0.id == payer.memberID && $0.userID == session.userID && $0.removed != true }
        }
    }
    private var reviewsLodging: Bool { original?.usesNights == true && mode == .nights && !store.isDemo }
    private var canSetHandled: Bool {
        guard let original else { return true }
        guard !hasDispute, original.handledAmounts?.isEmpty != false else { return false }
        guard let userID = session.userID else { return false }
        return current.members.contains { $0.userID == userID && $0.removed != true }
    }
    private var settlementCurrency: String {
        if let target = original?.exchange?.target { return target }
        if let original, currency == original.currency { return original.currency }
        return group.currency
    }
    private var showExchange: Bool { !currency.isEmpty && currency != settlementCurrency }
    private var retainsOriginalDate: Bool {
        guard let original else { return false }
        return original.createdAt.prefix(10) == quoteDate
    }

    private var quoteDate: String {
        Exchange.localDay(purchaseDate)
    }
    private var people: [String] {
        let available = availableMembers.map(\.id)
        let prior = original?.splits.map(\.memberID).filter { available.contains($0) } ?? []
        return (prior + available.filter { !prior.contains($0) }).filter { selected.contains($0) }
    }
    private var totalAmount: Int64? {
        if itemized { return bill.total > 0 ? bill.total : nil }
        guard let value = Money.parse(amount), value > 0 else { return nil }
        return value
    }
    private var ledgerValues: [String: String] {
        let inputs = mode == .nights ? Dictionary(uniqueKeysWithValues: people.map { ($0, spreading && stays[$0] != nil ? String(stays[$0]!.dayCount) : values[$0] ?? "1") }) : values
        return inputs.mapValues { value in
            var clean = value
                .replacingOccurrences(of: "−", with: "-")
                .replacingOccurrences(of: "–", with: "-")
            if clean.hasPrefix("+") { clean.removeFirst() }
            return clean
        }
    }
    private var portions: [Portion]? {
        guard let total = totalAmount, total > 0, !people.isEmpty else { return nil }
        return try? Ledger.split(total: total, people: people, mode: mode, values: ledgerValues)
    }
    private var previewPayerID: String {
        payers.first?.memberID ?? current.members.first?.id ?? ""
    }
    private var receiptPortions: [Portion] {
        guard !bill.items.isEmpty, bill.total > 0, !previewPayerID.isEmpty else { return [] }
        return (try? bill.split(payer: previewPayerID)) ?? []
    }
    private var payerSum: Int64? {
        guard payers.count > 1 else { return totalAmount }
        var sum: Int64 = 0
        for payer in payers {
            guard let value = Money.parse(payerText[payer.memberID] ?? "") else { return nil }
            sum += value
        }
        return sum
    }
    private var inputHint: String {
        switch mode {
        case .percent: return "0"
        case .shares, .nights: return "1"
        case .adjustment: return "±0.00"
        default: return "0.00"
        }
    }
    private var inputSuffix: String {
        switch mode {
        case .percent: return "%"
        case .shares: return "sh"
        case .nights: return "nights"
        case .equal: return ""
        case .exact, .adjustment: return currency
        }
    }
    private var repeatAllowed: Bool {
        guard let original, !store.isDemo else { return false }
        return original.kind == "expense" && original.bill == nil && original.exchange == nil && !spreading
    }
    private var archivedCategoryKeys: Set<String> {
        Set((current.categories ?? []).filter(\.archived).map { GroupCategory.key($0.path) })
    }

    private var categoryOptions: [CategoryMeta] {
        let shared = (current.categories ?? []).filter { !$0.archived }.map(\.path)
        let history = store.entries(in: current).filter { $0.kind != "settlement" }.compactMap(\.category)
        let names = CategoryMeta.grid.map(\.name) + AnalyticsCategory.web.map(\.id)
            + GroupCategory.financeDefaults + shared + history
        let selectedKey = GroupCategory.key(category)
        var seen: Set<String> = ["general", ""]
        let choices = names.compactMap { name -> CategoryMeta? in
            let key = GroupCategory.key(name)
            guard !archivedCategoryKeys.contains(key), seen.insert(key).inserted else { return nil }
            return CategoryMeta.named(key == selectedKey ? category : name)
        }
        if !seen.contains(selectedKey) { return choices + [CategoryMeta.named(category)] }
        return choices
    }

    private func createCategory() async {
        let path = newCategory.trimmingCharacters(in: .whitespacesAndNewlines).precomposedStringWithCanonicalMapping
        let key = GroupCategory.key(path)
        guard !path.isEmpty, path.utf16.count <= GroupCategory.limit,
              path.rangeOfCharacter(from: .controlCharacters) == nil else {
            categoryError = "Use 1 to 120 characters without line breaks."
            return
        }
        guard !archivedCategoryKeys.contains(key) else {
            categoryError = "That category is archived."
            return
        }
        savingCategory = true
        defer { savingCategory = false }
        do {
            if key == "general" {
                category = ""
            } else if let known = categoryOptions.first(where: { GroupCategory.key($0.name) == key }) {
                category = known.name
            } else {
                try await store.addCategory(path, to: current.id)
                category = path
            }
            autoCategory = false
            addingCategory = false
            showCategories = false
            newCategory = ""
            categoryError = nil
        } catch {
            categoryError = error.localizedDescription
        }
    }

    private var liveExchange: Exchange? {
        try? resolvedExchange()
    }
    private var convertedTotal: Int64? {
        guard let exchange = liveExchange, let total = totalAmount, total > 0 else { return nil }
        return try? exchange.convertedAmount(total)
    }
    private var splitIssue: String? {
        guard mode != .equal, !itemized, let total = totalAmount, total > 0, !people.isEmpty else { return nil }
        let filled = people.allSatisfy {
            !(values[$0] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        guard mode == .adjustment || filled else { return nil }
        do {
            _ = try Ledger.split(total: total, people: people, mode: mode, values: ledgerValues)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    if initialized {
                        if width >= 820 {
                            // Wide sheets (iPad, iPhone Duo open): money on the left,
                            // context and the receipt review on the right.
                            HStack(alignment: .top, spacing: 16) {
                                VStack(spacing: 16) {
                                    amountCard
                                    detailsCard
                                    if showExchange { exchangeCard }
                                    payersCard
                                    if itemized { receiptSplitCard } else { splitCard }
                                    spreadCard
                                }
                                .frame(maxWidth: .infinity)
                                VStack(spacing: 16) {
                                    receiptCard
                                    categoryCard
                                    notesCard
                                    if resolvingDispute { disputeReplyCard }
                                    if repeatAllowed { repeatCard }
                                }
                                .frame(maxWidth: .infinity)
                            }
                        } else {
                            VStack(spacing: 16) {
                                amountCard
                                detailsCard
                                receiptCard
                                if showExchange { exchangeCard }
                                payersCard
                                if itemized { receiptSplitCard } else { splitCard }
                                spreadCard
                                categoryCard
                                notesCard
                                if resolvingDispute { disputeReplyCard }
                                if repeatAllowed { repeatCard }
                            }
                        }
                    } else {
                        ProgressView("Preparing expense…")
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 80)
                    }
                }
                .padding(16)
                .frame(maxWidth: 1080)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .background(AppBackground())
            .alert("Review lodging changes", isPresented: $showsLodgingReview, presenting: lodgingReview) { review in
                Button("Save changes") { Task { await save(another: false, reviewed: review.entry) } }
                Button("Cancel", role: .cancel) { lodgingReview = nil }
            } message: { review in
                Text(lodgingReviewText(review))
            }
            .navigationTitle(original == nil ? "New expense" : "Edit expense")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .disabled(saving)
                }
            }
            .safeAreaInset(edge: .bottom) { saveBar }
            .sheet(isPresented: $addingMember) {
                MemberEditor { draft in
                    let id = try await store.addMember(groupID: group.id, draft: draft)
                    selected.insert(id)
                    if payers.isEmpty {
                        payers = [Payer(memberID: id, amount: 0)]
                    }
                }
            }
            .interactiveDismissDisabled(saving)
            .onAppear(perform: initialize)
            .task { await scanDraft() }
        }
    }

    // MARK: - Amount

    private var amountCard: some View {
        Card(padding: 20) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .center) {
                    Text(itemized ? "Receipt total" : "Amount")
                        .font(.splitEyebrow)
                        .foregroundStyle(.secondary)
                    Spacer()
                    currencyMenu
                }
                if itemized {
                    Text(Money.display(bill.total, currency))
                        .font(.splitAmount(38))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.55)
                        .accessibilityIdentifier("expense-amount")
                        .accessibilityLabel("Receipt total \(Money.display(bill.total, currency))")
                    Text(bill.items.isEmpty ? "Add items below to set the total." : "\(bill.items.count) \(bill.items.count == 1 ? "item" : "items")" + (currency != fx.home && bill.total > 0 ? " · " + fx.homeDisplay(bill.total, currency: currency) : ""))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    TextField("0.00", text: $amount)
                        .font(.splitAmount(38))
                        .foregroundStyle(Palette.ink)
                        .keyboardType(.decimalPad)
                        .focused($amountFocused)
                        .onChange(of: amount) { _, value in
                            // A hardware keyboard or paste can still send letters.
                            let clean = value.filter { $0.isASCII && ($0.isNumber || $0 == "." || $0 == ",") }
                            if clean != value { amount = clean }
                        }
                        .accessibilityIdentifier("expense-amount")
                        .accessibilityLabel("Amount in \(currency)")
                }
                if !itemized, let total = totalAmount, total > 0, currency != fx.home, settlementCurrency != fx.home || convertedTotal == nil {
                    Text(fx.homeDisplay(total, currency: currency))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if totalAmount != nil, currency != settlementCurrency, let converted = convertedTotal {
                    HStack(spacing: 6) {
                        Image(systemName: "arrow.triangle.2.circlepath")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Palette.evergreen)
                        Text("Settles in \(settlementCurrency) at \(Money.display(converted, settlementCurrency))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .task(id: [currency, fx.home]) { await fx.refresh(currencies: [currency], into: fx.home) }
    }

    private var currencyMenu: some View {
        Menu {
            ForEach(Money.currencies, id: \.self) { code in
                Button {
                    if currency != code { chargedText = "" }
                    currency = code
                    quote = nil
                    rateText = ""
                    rateError = nil
                    manualRate = false
                    error = nil
                } label: {
                    if code == currency {
                        Label(code, systemImage: "checkmark")
                    } else {
                        Text(code)
                    }
                }
            }
        } label: {
            composerPickerLabel(currency.isEmpty ? settlementCurrency : currency, expands: false)
        }
        .accessibilityIdentifier("expense-currency")
        .accessibilityLabel("Currency, \(currency)")
    }

    private func composerPickerLabel(_ title: String, expands: Bool = true) -> some View {
        HStack(spacing: 10) {
            Text(title).font(.subheadline.weight(.semibold))
                .frame(maxWidth: expands ? .infinity : nil, alignment: .leading)
            Image(systemName: "chevron.down")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
        .foregroundStyle(Palette.ink)
        .background(Palette.raised, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.line))
        .contentShape(Rectangle())
    }

    // MARK: - Details

    private var detailsCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 14) {
                SectionHeader(title: "Details")
                if original != nil && !resolvingDispute {
                    TextField("Reason for change (optional)", text: $reason)
                        .textFieldStyle(.roundedBorder)
                }
                TextField("Description", text: $title)
                    .font(.body)
                    .textInputAutocapitalization(.sentences)
                    .padding(.leading, MerchantMark.match(title) == nil ? 12 : 48)
                    .padding(.trailing, 12)
                    .overlay(alignment: .leading) {
                        // A recognised merchant shows its mark as you type.
                        if let mark = MerchantMark.match(title) {
                            MerchantBadge(mark: mark, size: 28)
                                .padding(.leading, 10)
                                .transition(.scale(scale: 0.6).combined(with: .opacity))
                        }
                    }
                    .animation(.spring(response: 0.3, dampingFraction: 0.7), value: MerchantMark.match(title)?.name)
                    .onChange(of: MerchantMark.match(title)?.name) { _, _ in
                        guard original == nil else { return }
                        if let suggested = MerchantMark.match(title)?.category, category.isEmpty || autoCategory {
                            withAnimation(.snappy) { category = suggested }
                            autoCategory = true
                        } else if MerchantMark.match(title) == nil, autoCategory {
                            withAnimation(.snappy) { category = "" }
                            autoCategory = false
                        }
                    }
                    .padding(.vertical, 12)
                    .frame(minHeight: 48)
                    .background(Palette.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 1))
                    .accessibilityIdentifier("expense-title")
                    .accessibilityLabel("Description")
                if title.count > 100 {
                    Text("\(title.count)/120")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(title.count > 120 ? Palette.negative : .secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
                Divider()
                DatePicker("Date", selection: $purchaseDate, in: ...Date(), displayedComponents: .date)
                    .font(.subheadline.weight(.medium))
                    .accessibilityLabel("Expense date")
                Divider()
                if current.kind == "trip" {
                    let automatic = current.defaultPhase(on: retainsOriginalDate ? original?.createdAt ?? quoteDate : quoteDate)
                    Picker("Trip phase", selection: $phase) {
                        Text("Automatic · " + automatic.title).tag(nil as TripPhase?)
                        ForEach(TripPhase.allCases) { phase in Text(phase.title).tag(Optional(phase)) }
                    }
                    Divider()
                }
                Toggle(isOn: $handled.animation(.snappy)) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Already handled").font(.subheadline.weight(.semibold))
                        Text("Counts as spending, not toward balances.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .tint(Palette.evergreen)
                .disabled(!canSetHandled || pending)
                .accessibilityIdentifier("composer-handled")
                Divider()
                Toggle(isOn: $pending.animation(.snappy)) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Pending").font(.subheadline.weight(.semibold))
                        Text("The amount may still change.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
                .tint(Palette.amber)
                .disabled(handled || !canSetPending)
                .accessibilityIdentifier("composer-pending")
                if pending {
                    TextField("Why is it pending? (optional)", text: $pendingNote, axis: .vertical)
                        .lineLimit(1...3)
                        .font(.subheadline)
                        .disabled(!canSetPending)
                        .accessibilityIdentifier("composer-pending-note")
                    if pendingNote.count > 450 {
                        Text("\(pendingNote.count)/500").font(.caption2.monospacedDigit())
                            .foregroundStyle(pendingNote.count > 500 ? Palette.negative : .secondary)
                    }
                }
            }
        }
    }

    // MARK: - Exchange

    private var exchangeCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    SectionHeader(
                        title: "Converted to \(settlementCurrency)",
                        subtitle: "Saved with the expense."
                    )
                    Button { showConverter = true } label: {
                        Image(systemName: "dollarsign.arrow.circlepath")
                    }
                    .buttonStyle(IconButton())
                    .accessibilityLabel("Open the currency converter")
                }
                VStack(alignment: .leading, spacing: 5) {
                    Text("Actually charged in \(settlementCurrency) (optional)")
                        .font(.subheadline.weight(.semibold))
                    TextField("0.00", text: $chargedText)
                        .keyboardType(.decimalPad)
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("Actually charged in \(settlementCurrency)")
                        .accessibilityIdentifier("composer-charged-amount")
                    Text("Overrides the exchange rate.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if let exchange = liveExchange {
                    VStack(alignment: .leading, spacing: 4) {
                        Text((exchange.statementAmount == nil ? "≈ " : "") + (convertedTotal.map { Money.display($0, settlementCurrency) } ?? "\(settlementCurrency) —"))
                            .font(.splitAmount(24, weight: .bold))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.6)
                            .contentTransition(.numericText())
                            .accessibilityIdentifier("composer-converted")
                        if exchange.statementAmount != nil {
                            Text("Charged amount override")
                                .font(.subheadline.weight(.semibold))
                        }
                        Text("\(exchange.statementAmount == nil ? "at" : "Saved rate") 1 \(currency) = \(FXMath.rateText(exchange.rateE8)) \(settlementCurrency) (\(rateSource(exchange)))")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                        if quoteIsCached && !manualRate {
                            Label("Offline: last saved rate", systemImage: "wifi.slash")
                                .font(.caption)
                                .foregroundStyle(Palette.amber)
                        }
                    }
                }
                if manualRate {
                    HStack(spacing: 8) {
                        Text("1 \(currency) =").font(.subheadline).foregroundStyle(.secondary)
                        TextField("Rate", text: $rateText)
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                            .font(.splitAmount(17))
                            .accessibilityLabel("Exchange rate, one \(currency) in \(settlementCurrency)")
                            .accessibilityIdentifier("composer-rate")
                        Text(settlementCurrency).font(.subheadline).foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 48)
                    .background(Palette.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 1))
                } else if quote == nil, let rateError {
                    InlineError(text: rateError)
                } else if quote == nil {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Looking up the rate for \(FXQuote.shortDay(quoteDate))…")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .frame(minHeight: 44, alignment: .leading)
                }
                HStack(spacing: 8) {
                    if manualRate {
                        Button { manualRate = false; if quote == nil { Task { await loadRate() } } } label: { Label(quote?.source == "Trip" ? "Use trip rate" : "Use saved or published rate", systemImage: "arrow.uturn.backward") }
                            .buttonStyle(GhostButton())
                    } else {
                        Button {
                            if let quote { rateText = NSDecimalNumber(decimal: quote.rate).stringValue }
                            manualRate = true
                        } label: { Label("Edit rate", systemImage: "pencil") }
                            .buttonStyle(GhostButton())
                            .accessibilityIdentifier("composer-edit-rate")
                    }
                    if !manualRate, quote?.source == "Trip" {
                        Button("Use published rate") { Task { await loadRate(publishedOnly: true) } }
                            .buttonStyle(GhostButton())
                    }
                    Spacer(minLength: 0)
                }
                if [currency, settlementCurrency].contains("ARS") {
                    Text("Paid at the blue or card rate? Edit the rate.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .task(id: currency + quoteDate) { await loadRate() }
        }
        .sheet(isPresented: $showConverter) {
            ConverterView(initialAmount: totalAmount, from: currency, to: settlementCurrency, initialDate: Exchange.date(fromDay: quoteDate))
        }
    }

    private func rateSource(_ exchange: Exchange) -> String {
        let date = FXQuote.shortDay(exchange.date)
        let publication = exchange.date > quoteDate ? "latest available, " + date : date
        switch exchange.source {
        case "Manual": return "your rate"
        case "Trip": return "trip rate"
        case "Statement": return "from statement amount"
        case "BCRA": return "BCRA official, " + publication
        default: return "Frankfurter, " + publication
        }
    }

    private func loadRate(publishedOnly: Bool = false) async {
        let base = currency
        guard !base.isEmpty, base != settlementCurrency else { return }
        rateText = ""
        quote = nil
        rateError = nil
        quoteIsCached = false
        manualRate = false
        if !publishedOnly, let original, base == original.currency, let exchange = original.exchange, exchange.target == settlementCurrency {
            if exchange.source == "Manual" {
                manualRate = true
                rateText = NSDecimalNumber(decimal: exchange.rate).stringValue
            } else {
                quote = exchange
                return
            }
        }
        if !publishedOnly, !manualRate, settlementCurrency == group.currency, let tripRate = group.tripRates?[base] {
            quote = Exchange(target: settlementCurrency, rateE8: tripRate, date: quoteDate, source: "Trip")
            return
        }
        do {
            let fetched = try await fx.quote(base: base, target: settlementCurrency, date: quoteDate)
            guard !Task.isCancelled, base == currency else { return }
            quote = fetched.exchange
            quoteIsCached = fx.offline
        } catch {
            guard !Task.isCancelled else { return }
            rateError = "No published rate right now. Edit the rate to enter your own."
        }
    }

    // MARK: - Payers

    private var payersCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                Text("Paid by").font(.headline).foregroundStyle(Palette.ink)
                if payers.count > 1 {
                    Text("Enter how much each person paid.").font(.caption).foregroundStyle(.secondary)
                }
                if payers.isEmpty {
                    Text("This group has no members to choose from yet.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(payers) { payer in
                        payerRow(payer)
                        if payer.memberID != payers.last?.memberID {
                            Rectangle().fill(Palette.line).frame(height: 1)
                        }
                    }
                }
                if payers.count > 1 {
                    Button("Add another payer", systemImage: "person.badge.plus") { addPayer() }
                        .buttonStyle(GhostButton())
                        .disabled(payers.count == availableMembers.count)
                    HStack(spacing: 8) {
                        Text("Paid \(payerSum.map { Money.display($0, currency) } ?? "—") of \(totalAmount.map { Money.display($0, currency) } ?? "—")")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(totalAmount != nil && payerSum == totalAmount ? Palette.positive : Palette.negative)
                        Spacer(minLength: 0)
                        Button("Split evenly") { splitPayersEvenly() }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Palette.evergreen)
                            .frame(minHeight: 44)
                            .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func payerRow(_ payer: Payer) -> some View {
        let name = personName(payer.memberID)
        return HStack(spacing: 12) {
            Avatar(name: name, size: 36)
            VStack(alignment: .leading, spacing: 5) {
                Menu {
                    ForEach(payersInMenu.filter { member in
                        member.id == payer.memberID || !payers.contains { $0.memberID == member.id }
                    }) { member in
                        Button {
                            changePayer(payer, to: member.id)
                        } label: {
                            Label(displayName(member.id), systemImage: member.id == payer.memberID ? "checkmark" : "person")
                        }
                    }
                    if payers.count == 1 && availableMembers.count > 1 {
                        Divider()
                        Button("Multiple people…", systemImage: "person.2", action: addPayer)
                            .accessibilityIdentifier("expense-add-payer")
                    }
                } label: {
                    composerPickerLabel(displayName(payer.memberID))
                }
                .accessibilityLabel("Paid by \(displayName(payer.memberID))")
                if payers.count > 1 {
                    HStack(spacing: 4) {
                        TextField("0.00", text: payerBinding(payer.memberID))
                            .keyboardType(.decimalPad)
                            .multilineTextAlignment(.leading)
                            .font(.splitAmount(15))
                            .frame(maxWidth: 120)
                            .accessibilityLabel("Amount paid by \(name)")
                        Text(currency)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                } else if let total = totalAmount {
                    Text("Paid the full \(Money.display(total, currency))")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    Text("Paid the full amount")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            if payers.count > 1 {
                Button { removePayer(payer) } label: {
                    Image(systemName: "minus.circle")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(Palette.negative)
                .accessibilityLabel("Remove \(name) as a payer")
            } else if let total = totalAmount {
                AmountText(minor: total, currency: currency, size: 15)
            }
        }
    }

    private func changePayer(_ payer: Payer, to id: String) {
        guard id != payer.memberID,
              let index = payers.firstIndex(where: { $0.memberID == payer.memberID }) else { return }
        payers[index].memberID = id
        payerText[id] = payerText.removeValue(forKey: payer.memberID)
        error = nil
    }

    private func addPayer() {
        guard let person = availableMembers.first(where: { member in
            !payers.contains(where: { $0.memberID == member.id })
        }) else {
            error = "Everyone in this group is already a payer."
            return
        }
        if payers.count == 1, let first = payers.first, let total = totalAmount {
            payerText[first.memberID] = Money.input(total)
        }
        payers.append(Payer(memberID: person.id, amount: 0))
        payerText[person.id] = "0.00"
        error = nil
    }

    private func removePayer(_ payer: Payer) {
        guard payers.count > 1 else { return }
        payers.removeAll { $0.memberID == payer.memberID }
        payerText[payer.memberID] = nil
        error = nil
    }

    private func splitPayersEvenly() {
        guard let total = totalAmount, !payers.isEmpty,
              let shares = try? Ledger.allocate(total: total, weights: payers.map { _ in 1 }) else { return }
        for (payer, share) in zip(payers, shares) {
            payerText[payer.memberID] = Money.input(share)
        }
        error = nil
    }

    private func payerBinding(_ id: String) -> Binding<String> {
        Binding(
            get: { payerText[id] ?? "" },
            set: { payerText[id] = $0 }
        )
    }

    // MARK: - Split

    private var spreadCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                Toggle("Spread over days", isOn: $spreading)
                    .disabled(recurrence != "off")
                if spreading {
                    DatePicker("First day", selection: $spreadStart, displayedComponents: .date)
                    DatePicker("End date (excluded)", selection: $spreadEnd, displayedComponents: .date)
                    if reviewsLodging {
                        DisclosureGroup("Enter actual nightly prices") {
                            TextField("One date and price per line", text: $nightPrices, axis: .vertical)
                                .textInputAutocapitalization(.never)
                                .lineLimit(3...7)
                            Text("Supply every booked night if the merchant repriced the stay.")
                                .font(.caption)
                        }
                    }
                    if mode == .nights && !itemized {
                        Text("Plain night counts start on the first day.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    private var splitCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                Text("Split with").font(.headline).foregroundStyle(Palette.ink)
                Menu {
                    ForEach(SplitMode.allCases, id: \.self) { option in
                        Button {
                            guard mode != option else { return }
                            mode = option
                            values = option == .nights ? Dictionary(uniqueKeysWithValues: people.map { ($0, "1") }) : [:]
                            error = nil
                        } label: {
                            Label(option.title, systemImage: option == mode ? "checkmark" : "person.2")
                        }
                        .accessibilityIdentifier("expense-split-mode-\(option.rawValue)")
                    }
                } label: {
                    composerPickerLabel(mode.title)
                }
                .accessibilityLabel("Split method, \(mode.title)")
                Text(mode.detail).font(.caption).foregroundStyle(.secondary)
                if !availableMembers.isEmpty {
                    Button(selected.count == availableMembers.count ? "Clear everyone" : "Select everyone") {
                        selected = selected.count == availableMembers.count ? [] : Set(availableMembers.map(\.id))
                    }
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
                }
                Rectangle().fill(Palette.line).frame(height: 1)
                if availableMembers.isEmpty {
                    Text("Add someone to this group before choosing a split.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(availableMembers) { person in
                        participantRow(person)
                    }
                }
                Button { addingMember = true } label: {
                    Label("Add a person", systemImage: "person.badge.plus")
                        .font(.subheadline.weight(.semibold))
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(Palette.evergreen)
                .accessibilityIdentifier("expense-add-member")
                if mode == .adjustment {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Equal split, then + or − per person. Must total zero.")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Button("Start from equal") {
                            values = Dictionary(uniqueKeysWithValues: people.map { ($0, "0.00") })
                            error = nil
                        }
                        .buttonStyle(GhostButton())
                        .disabled(people.isEmpty)
                    }
                    .padding(.top, 2)
                }
                if let splitIssue {
                    InlineError(text: splitIssue)
                }
                splitSummary
            }
        }
    }

    private func stayDate(_ id: String, _ field: WritableKeyPath<ExpenseSpread, String>, fallback: Date) -> Binding<Date> {
        Binding(
            get: { stays[id].flatMap { ExpenseSpread.localDate($0[keyPath: field]) } ?? fallback },
            set: { stays[id]?[keyPath: field] = Exchange.localDay($0) }
        )
    }

    private func participantRow(_ person: Person) -> some View {
        let included = selected.contains(person.id)
        let share = preview(person.id)
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 10) {
                Button {
                    toggle(person)
                } label: {
                    HStack(spacing: 10) {
                        Image(systemName: included ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 19, weight: .semibold))
                            .foregroundStyle(included ? Palette.evergreen : .secondary)
                        Avatar(name: person.name, size: 28)
                        Text(displayName(person.id))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("expense-split-\(person.id)")
                .accessibilityLabel("Include \(person.name) in the split")
                .accessibilityValue(included ? "Included" : "Not included")
                .accessibilityAddTraits(included ? .isSelected : [])

                if included {
                    if mode == .equal {
                        if let share {
                            AmountText(minor: share, currency: currency, size: 15)
                                .frame(maxWidth: 104, alignment: .trailing)
                        } else {
                            Text("—").foregroundStyle(.tertiary)
                        }
                    } else if mode == .nights, spreading, let stay = stays[person.id] {
                        Text("\(stay.dayCount) nights").font(.subheadline)
                    } else {
                        HStack(spacing: 3) {
                            TextField(inputHint, text: valueBinding(person.id))
                                .keyboardType(mode == .nights ? .numberPad : mode == .adjustment ? .numbersAndPunctuation : .decimalPad)
                                .multilineTextAlignment(.trailing)
                                .font(.splitAmount(15))
                                .frame(width: 76)
                                .accessibilityLabel("\(person.name) \(mode.title)")
                            Text(inputSuffix)
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.secondary)
                                .frame(minWidth: 14, alignment: .leading)
                        }
                    }
                }
            }
            if included, mode == .nights, spreading {
                Toggle("Use stay dates for \(person.name)", isOn: Binding(
                    get: { stays[person.id] != nil },
                    set: { enabled in
                        stays[person.id] = enabled ? ExpenseSpread(start: Exchange.localDay(spreadStart), end: Exchange.localDay(spreadEnd)) : nil
                    }
                ))
                if stays[person.id] != nil {
                    DatePicker("Check-in", selection: stayDate(person.id, \.start, fallback: spreadStart), displayedComponents: .date)
                    DatePicker("Check-out", selection: stayDate(person.id, \.end, fallback: spreadEnd), displayedComponents: .date)
                }
            }
            if included, mode != .equal, let share {
                Text("Share \(Money.display(share, currency))")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .padding(.leading, 57)
            }
            if included, mode == .adjustment {
                Text("Add + or − to the equal share. The adjustments must total zero.")
                    .font(.caption2)
                    .foregroundStyle(.tertiary)
                    .padding(.leading, 57)
            }
        }
        .padding(.vertical, 2)
    }

    @ViewBuilder
    private var splitSummary: some View {
        if let total = totalAmount, !people.isEmpty {
            HStack(spacing: 8) {
                Image(systemName: portions == nil ? "exclamationmark.circle" : "checkmark.circle.fill")
                    .foregroundStyle(portions == nil ? Palette.amber : Palette.positive)
                Text(portions == nil
                     ? "Check the split before saving."
                     : "\(Money.display(total, currency)) allocated across \(people.count) \(people.count == 1 ? "person" : "people").")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .combine)
        } else if totalAmount != nil {
            Text("Choose at least one person to share this expense.")
                .font(.caption)
                .foregroundStyle(Palette.negative)
        }
    }

    private var receiptSplitCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeader(title: "Split")
                if receiptPortions.isEmpty {
                    Text("Add at least one line item to preview each person’s share.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(receiptPortions, id: \.memberID) { portion in
                        HStack(spacing: 10) {
                            Avatar(name: personName(portion.memberID), size: 30)
                            Text(displayName(portion.memberID))
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Palette.ink)
                            Spacer()
                            AmountText(minor: portion.amount, currency: currency, size: 15)
                        }
                        .frame(minHeight: 40)
                        .accessibilityElement(children: .combine)
                    }
                }
                Text("Unclaimed items stay with \(personName(previewPayerID)).")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func toggle(_ person: Person) {
        if selected.contains(person.id) {
            selected.remove(person.id)
        } else {
            selected.insert(person.id)
        }
        error = nil
    }

    private func preview(_ id: String) -> Int64? {
        portions?.first { $0.memberID == id }?.amount
    }

    private func valueBinding(_ id: String) -> Binding<String> {
        Binding(
            get: { values[id] ?? (mode == .nights ? "1" : "") },
            set: { values[id] = $0 }
        )
    }

    // MARK: - Category

    private var categoryCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader(title: "Category", subtitle: category.isEmpty ? "General" : category)
                DisclosureGroup("Choose category", isExpanded: $showCategories) {
                    VStack(alignment: .leading, spacing: 8) {
                        TextField("Search categories", text: $categorySearch)
                            .textFieldStyle(.roundedBorder)
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 118), spacing: 8)], alignment: .leading, spacing: 8) {
                            if categorySearch.isEmpty || "General".localizedCaseInsensitiveContains(categorySearch) {
                                categoryButton(CategoryMeta.all[0], clearing: true)
                            }
                            ForEach(categoryOptions.filter {
                                categorySearch.isEmpty || $0.name.localizedCaseInsensitiveContains(categorySearch)
                            }) { meta in
                                categoryButton(meta, clearing: false)
                            }
                        }
                    }
                }
                Button(addingCategory ? "Cancel new category" : "New category") {
                    addingCategory.toggle()
                    categoryError = nil
                }
                .disabled(savingCategory)
                if addingCategory {
                    TextField("Category name", text: $newCategory)
                        .textFieldStyle(.roundedBorder)
                    Button("Add category") { Task { await createCategory() } }
                        .disabled(savingCategory)
                }
                if let categoryError {
                    Text(categoryError).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func categoryButton(_ meta: CategoryMeta, clearing: Bool) -> some View {
        let isSelected = clearing
            ? (category.isEmpty || category.caseInsensitiveCompare("General") == .orderedSame)
            : category.caseInsensitiveCompare(meta.name) == .orderedSame
        return Button {
            category = clearing ? "" : meta.name
            showCategories = false
            categorySearch = ""
            autoCategory = false
            error = nil
        } label: {
            Chip(title: meta.name, symbol: meta.symbol, selected: isSelected)
        }
        .buttonStyle(.plain)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityIdentifier("expense-category-\(meta.name)")
        .accessibilityLabel("\(meta.name) category")
        .accessibilityValue(isSelected ? "Selected" : "Not selected")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    // MARK: - Notes and receipt

    private var notesCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeader(title: "Notes")
                TextField("Add a note for everyone in \(group.name)…", text: $notes, axis: .vertical)
                    .lineLimit(3...8)
                    .font(.body)
                    .textInputAutocapitalization(.sentences)
                    .padding(12)
                    .background(Palette.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 1))
                    .accessibilityIdentifier("expense-notes")
                    .accessibilityLabel("Notes")
                    .onChange(of: notes) { _, value in
                        if value.count > 2000 { notes = String(value.prefix(2000)) }
                    }
                if notes.count >= 1900 {
                    Text("\(notes.count)/2,000")
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(notes.count >= 2000 ? Palette.negative : .secondary)
                        .frame(maxWidth: .infinity, alignment: .trailing)
                }
            }
        }
    }

    private var receiptCard: some View {
        Card {
            if let draftScanNote {
                Text(draftScanNote)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.bottom, 10)
            }
            ReceiptComposer(
                bill: $bill,
                photos: $photos,
                itemized: $itemized,
                processing: $reading,
                existing: original?.receiptIDs?.count ?? 0,
                mustItemize: original?.bill != nil,
                members: availableMembers,
                payerID: previewPayerID,
                currentUserID: session.userID,
                currency: currency,
                chipsEditable: !(original?.bill?.items.contains { !$0.memberIDs.isEmpty } ?? false)
            )
        }
    }

    // MARK: - Repeat

    private var repeatCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 10) {
                SectionHeader(title: "Repeat")
                if repeatWorking {
                    ProgressView().frame(minHeight: 44, alignment: .leading)
                }
                Menu {
                    ForEach(["off", "daily", "weekly", "monthly", "yearly"], id: \.self) { cadence in
                        Button {
                            Task { await setRepeat(cadence) }
                        } label: {
                            if recurrence == cadence {
                                Label(cadence.capitalized, systemImage: "checkmark")
                            } else {
                                Text(cadence.capitalized)
                            }
                        }
                    }
                } label: {
                    HStack {
                        Text(recurrence == "off" ? "Off" : recurrence.capitalized)
                            .font(.subheadline.weight(.semibold))
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down")
                            .font(.caption2.weight(.bold))
                    }
                    .padding(.horizontal, 12)
                    .frame(minHeight: 48)
                    .foregroundStyle(Palette.ink)
                    .background(Palette.raised)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .accessibilityLabel("Repeat schedule, \(recurrence == "off" ? "off" : recurrence)")
                Text("Doesn’t change the amount or split.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func setRepeat(_ cadence: String) async {
        guard let original, !repeatWorking else { return }
        repeatWorking = true
        error = nil
        defer { repeatWorking = false }
        do {
            _ = try await store.groupAction(group.id, "repeat", ["entryID": original.id, "cadence": cadence])
            recurrence = cadence
        } catch {
            self.error = error.localizedDescription
        }
    }

    // MARK: - Save

    private var saveBar: some View {
        VStack(spacing: 8) {
            if let error {
                InlineError(text: error)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack(spacing: 10) {
                if original == nil && draft == nil {
                    Button {
                        Task { await save(another: true) }
                    } label: {
                        Label("Save + new", systemImage: "plus")
                            .labelStyle(.titleAndIcon)
                            .lineLimit(1)
                    }
                    .buttonStyle(GhostButton())
                    .fixedSize()
                    .disabled(!initialized || saving || reading || repeatWorking)
                    .accessibilityIdentifier("save-expense-another")
                    .accessibilityLabel("Save and add another")
                }
                Button {
                    Task { await save(another: false) }
                } label: {
                    HStack(spacing: 8) {
                        if saving { ProgressView().tint(Palette.hero) }
                        Text(saving ? "Working…" : reviewsLodging ? "Review changes" : "Save expense")
                        if !saving, let total = totalAmount {
                            Text(Money.display(total, currency))
                                .font(.splitAmount(14, weight: .semibold))
                                .opacity(0.75)
                                .lineLimit(1)
                                .minimumScaleFactor(0.7)
                        }
                    }
                }
                .buttonStyle(SolidButton())
                .disabled(!initialized || saving || reading || repeatWorking)
                .accessibilityIdentifier("save-expense")
                .accessibilityLabel(saving ? "Saving expense" : "Save expense")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 6)
        .background(.ultraThinMaterial, ignoresSafeAreaEdges: .bottom)
        .overlay(alignment: .top) {
            Rectangle().fill(Palette.line).frame(height: 0.5)
        }
    }

    private var disputeReplyCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 8) {
                SectionHeader(title: "Reply to resolve the dispute")
                TextField("Write a reply", text: $disputeReply, axis: .vertical)
                    .lineLimit(3...7)
            }
        }
    }

    private func lodgingReviewText(_ review: ExpenseStore.ExpenseEditPreview) -> String {
        guard let original else { return "" }
        let settlement = review.entry.exchange?.target ?? review.entry.currency
        let balances = Ledger.balances(store.entries.filter { $0.groupID == group.id }, currency: settlement)
        return current.members.compactMap { member in
            let before = original.splits.first { $0.memberID == member.id }?.amount ?? 0
            let after = review.entry.splits.first { $0.memberID == member.id }?.amount ?? 0
            let delta = review.balanceChanges[member.id] ?? 0
            guard before != 0 || after != 0 || delta != 0 else { return nil }
            let net = balances[member.id, default: 0] + delta
            let result = net > 0 ? "group credit \(Money.text(net, settlement))" :
                net < 0 ? "owes the group \(Money.text(-net, settlement))" : "settled in the group"
            let change = delta == 0 ? "" : " · \(result)"
            return "\(member.name): \(Money.text(before, original.currency)) → \(Money.text(after, review.entry.currency))\(change)"
        }.joined(separator: "\n")
    }

    private func actualNightPrices() throws -> [String: Int64]? {
        var prices: [String: Int64] = [:]
        for line in nightPrices.split(whereSeparator: \.isNewline) {
            let fields = line.split(whereSeparator: \.isWhitespace).map(String.init)
            if fields.isEmpty { continue }
            guard fields.count == 2, prices[fields[0]] == nil, let cost = Money.parse(fields[1]) else {
                throw LedgerError.invalid("Use one date and price per line, with each date listed once.")
            }
            prices[fields[0]] = cost
        }
        return prices.isEmpty ? nil : prices
    }

    private func save(another: Bool, reviewed: LedgerEntry? = nil) async {
        guard !saving, !reading, !repeatWorking else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            let entry = try reviewed ?? buildEntry()
            if reviewed == nil, reviewsLodging, let original {
                lodgingReview = try await store.previewExpenseEdit(original, to: entry,
                    disputeReply: resolvingDispute ? disputeReply : nil, nightPrices: actualNightPrices())
                showsLodgingReview = true
                return
            }
            try await store.saveReceipted(entry, original: original, photos: photos,
                                          reason: resolvingDispute ? nil : String(reason.prefix(500)),
                                          disputeReply: resolvingDispute ? disputeReply : nil)
            if let draft {
                do { try store.removeReceiptDraft(draft.id) }
                catch { store.error = "Expense saved. The local receipt draft could not be cleared." }
            }
            if another, original == nil {
                resetForAnother()
            } else {
                onSaved?()
                dismiss()
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func buildEntry() throws -> LedgerEntry {
        guard initialized else { throw LedgerError.invalid("The expense is still loading. Try again in a moment.") }
        guard Money.currencies.contains(currency) else { throw LedgerError.invalid("Choose a supported currency.") }
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard cleanTitle.count <= 120 else { throw LedgerError.invalid("Use a description of 120 characters or fewer.") }
        guard notes.count <= 2000 else { throw LedgerError.invalid("Notes can be up to 2,000 characters.") }
        guard !current.members.isEmpty else { throw LedgerError.invalid("Add someone to this group before recording an expense.") }

        let total: Int64
        if itemized {
            guard bill.total > 0 else { throw LedgerError.invalid("Add at least one line item so the receipt has a total.") }
            guard bill.total <= Money.maxAmount else { throw LedgerError.invalid("This receipt total is too large to record.") }
            total = bill.total
        } else {
            guard let parsed = Money.parse(amount), parsed > 0 else {
                throw LedgerError.invalid("Enter an amount greater than zero, with up to two decimal places.")
            }
            total = parsed
        }

        let payerList = try validatedPayers(total: total)
        guard let primary = payerList.first else { throw LedgerError.invalid("Choose who paid for this expense.") }

        var splits: [Portion]
        if itemized {
            splits = try bill.split(payer: primary.memberID)
            guard !splits.isEmpty else { throw LedgerError.invalid("Add line items with prices to split this receipt.") }
        } else {
            guard !people.isEmpty else { throw LedgerError.invalid("Choose at least one person to share this expense.") }
            splits = try Ledger.split(total: total, people: people, mode: mode, values: ledgerValues)
            if mode == .nights && spreading {
                for index in splits.indices { splits[index].stay = stays[splits[index].memberID] }
            }
        }

        let created: String
        if let original, retainsOriginalDate {
            created = original.createdAt
        } else {
            let instant = ISO8601DateFormatter().string(from: purchaseDate)
            // Keep the selected civil date in the stored date part used by the ledger.
            created = currency != settlementCurrency || current.kind == "trip" || instant.prefix(10) != quoteDate
                ? quoteDate + "T12:00:00Z" : instant
        }

        var entry = LedgerEntry(
            id: entryID,
            groupID: group.id,
            title: cleanTitle.isEmpty ? "Shared expense" : cleanTitle,
            amount: total,
            currency: currency,
            paidBy: primary.memberID,
            splits: splits,
            category: category.isEmpty ? nil : category,
            bill: itemized ? bill : nil,
            receiptIDs: original?.receiptIDs,
            kind: original?.kind ?? "expense",
            editable: original?.editable,
            recurrence: recurrence == "off" ? nil : recurrence,
            splitMode: itemized ? .exact : mode == .nights ? .shares : mode,
            createdAt: created
        )
        entry.phase = current.kind == "trip" ? phase : original?.phase
        if spreading {
            let spread = ExpenseSpread(start: Exchange.localDay(spreadStart), end: Exchange.localDay(spreadEnd))
            let count = spread.dayCount
            guard (1...366).contains(count), splits.allSatisfy({ ($0.nights ?? 0) <= count }) else {
                throw LedgerError.invalid("Choose a date range up to 366 days that covers everyone’s nights.")
            }
            guard splits.allSatisfy({ portion in
                guard let stay = portion.stay else { return true }
                return stay.dayCount > 0 && stay.start >= spread.start && stay.end <= spread.end
            }) else { throw LedgerError.invalid("Choose check-in and check-out within the expense’s spread.") }
            entry.spread = spread
        }
        if payerList.count > 1 { entry.payers = payerList }
        let cleanNotes = notes.trimmingCharacters(in: .whitespacesAndNewlines)
        entry.notes = cleanNotes.isEmpty ? nil : cleanNotes
        entry.handled = handled ? true : nil
        let cleanPending = pendingNote.trimmingCharacters(in: .whitespacesAndNewlines)
        guard cleanPending.count <= 500 else { throw LedgerError.invalid("Write a pending note of up to 500 characters.") }
        entry.pending = pending && !handled ? true : nil
        entry.pendingNote = entry.pending == true && !cleanPending.isEmpty ? cleanPending : nil
        entry.refundOf = original?.refundOf
        entry.commentCount = original?.commentCount
        entry.likeCount = original?.likeCount
        entry.likedByMe = original?.likedByMe

        if let exchange = try resolvedExchange() {
            entry.exchange = exchange
            _ = try exchange.converting(entry)
        }
        if let original, !itemized, entry.splits == original.splits {
            entry.splitMode = original.splitMode
        }
        return entry
    }

    private func validatedPayers(total: Int64) throws -> [Payer] {
        guard !payers.isEmpty else { throw LedgerError.invalid("Choose who paid for this expense.") }
        let memberIDs = Set(current.members.map(\.id))
        guard Set(payers.map(\.memberID)).count == payers.count else {
            throw LedgerError.invalid("Each payer can only be listed once.")
        }
        guard payers.allSatisfy({ memberIDs.contains($0.memberID) }) else {
            throw LedgerError.invalid("Choose payers from this group.")
        }
        if payers.count == 1 {
            return [Payer(memberID: payers[0].memberID, amount: total)]
        }
        var result: [Payer] = []
        for payer in payers {
            guard let value = Money.parse(payerText[payer.memberID] ?? "") else {
                throw LedgerError.invalid("Enter how much each payer paid, with up to two decimal places.")
            }
            result.append(Payer(memberID: payer.memberID, amount: value))
        }
        guard result.reduce(0, { $0 + $1.amount }) == total else {
            throw LedgerError.invalid("What each payer paid must add up to \(Money.display(total, currency)).")
        }
        return result
    }

    private func resolvedExchange() throws -> Exchange? {
        guard currency != settlementCurrency else { return nil }
        let charged = Money.parse(chargedText)
        if !chargedText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && (charged ?? 0) <= 0 {
            throw LedgerError.invalid("Enter a positive amount actually charged.")
        }
        if manualRate {
            guard let units = Exchange.units(rateText) else {
                throw LedgerError.invalid("Enter a positive manual rate with up to eight decimal places.")
            }
            return Exchange(target: settlementCurrency, rateE8: units, date: quoteDate, source: "Manual", statementAmount: charged)
        }
        if var exchange = quote, exchange.target == settlementCurrency, exchange.rateE8 > 0 {
            exchange.statementAmount = charged
            if exchange.source == "Statement", charged == nil {
                if settlementCurrency == group.currency, let tripRate = group.tripRates?[currency] {
                    return Exchange(target: settlementCurrency, rateE8: tripRate, date: quoteDate, source: "Trip")
                }
                exchange.source = "Manual"
            }
            return exchange
        }
        if let charged, let total = totalAmount, let rate = Exchange.impliedRate(original: total, charged: charged) {
            return Exchange(target: settlementCurrency, rateE8: rate, date: quoteDate, source: "Statement", statementAmount: charged)
        }
        throw LedgerError.invalid("Enter a rate or the amount charged.")
    }

    // MARK: - Initialization

    private func scanDraft() async {
        guard let draft, draftScanNote == nil else { return }
        reading = true
        let reader = Task.detached(priority: .userInitiated) { ReceiptReader.readDraft(draft.photos) }
        let suggestion = await withTaskCancellationHandler {
            await reader.value
        } onCancel: {
            reader.cancel()
        }
        reading = false
        guard !Task.isCancelled else { return }
        if bill.items.isEmpty { bill = suggestion }
        draftScanNote = suggestion.items.isEmpty
            ? "No prices found. Add items and who had them."
            : "Review the suggested line items and choose who shared each one."
    }

    private func initialize() {
        guard !initialized else { return }
        initialized = true
        currency = original?.currency ?? group.currency
        title = original?.title ?? draft?.title ?? ""
        if let draft {
            entryID = draft.id
            photos = draft.photos
            purchaseDate = draft.capturedAt
        }
        amount = original.map { Money.input($0.amount) } ?? ""
        #if DEBUG
        // Simulator QA: `-splitComposerCurrency USD -splitComposerAmount 12 -splitComposerTitle Taxi` presets a new expense.
        if original == nil, draft == nil, let preset = UserDefaults.standard.string(forKey: "splitComposerCurrency"), Money.currencies.contains(preset) {
            currency = preset
            amount = UserDefaults.standard.string(forKey: "splitComposerAmount") ?? amount
            title = UserDefaults.standard.string(forKey: "splitComposerTitle") ?? title
        }
        #endif
        phase = original?.phase
        category = original?.category ?? ""
        chargedText = original?.exchange?.statementAmount.map(Money.input) ?? ""
        notes = original?.notes ?? ""
        handled = original?.isHandled ?? false
        pending = original?.isPending ?? false
        pendingNote = original?.pendingNote ?? ""
        bill = original?.bill ?? ReceiptBill()
        itemized = original?.bill != nil || draft != nil
        recurrence = original?.recurrence ?? "off"

        if let original {
            entryID = original.id
            purchaseDate = Exchange.date(fromDay: String(original.createdAt.prefix(10))) ?? Date()
            payers = original.allPayers
            payerText = Dictionary(uniqueKeysWithValues: original.allPayers.map { ($0.memberID, Money.input($0.amount)) })
            if currency != settlementCurrency, let exchange = original.exchange, exchange.target == settlementCurrency {
                if exchange.source == "Manual" {
                    manualRate = true
                    rateText = NSDecimalNumber(decimal: exchange.rate).stringValue
                } else {
                    quote = exchange
                }
            }
            let known = Set(current.members.map(\.id))
            selected = Set(original.splits.map(\.memberID)).intersection(known)
            if let spread = original.spread,
               let start = ExpenseSpread.localDate(spread.start), let end = ExpenseSpread.localDate(spread.end) {
                spreading = true
                spreadStart = start
                spreadEnd = end
            }
            switch original.usesNights ? .nights : original.splitMode {
            case .nights:
                mode = .nights
                stays = Dictionary(uniqueKeysWithValues: original.splits.compactMap { portion in
                    portion.stay.map { (portion.memberID, $0) }
                })
                values = Dictionary(uniqueKeysWithValues: original.splits.map { ($0.memberID, String($0.nights ?? 1)) })
            case .equal:
                mode = .equal
            case .adjustment:
                mode = .adjustment
                prepareAdjustmentValues()
            case .exact, .percent, .shares:
                mode = .exact
                values = Dictionary(uniqueKeysWithValues: original.splits.map { ($0.memberID, Money.input($0.amount)) })
            }
        } else {
            let me = current.members.first { $0.userID == session.userID } ?? current.members.first
            if let me { payers = [Payer(memberID: me.id, amount: 0)] }
            selected = Set(availableMembers.map(\.id))
            if let weights = current.defaultWeights, !weights.isEmpty {
                let known = Set(current.members.map(\.id))
                let ids = weights.keys.filter { known.contains($0) }
                if !ids.isEmpty {
                    selected = Set(ids)
                    mode = .shares
                    values = Dictionary(uniqueKeysWithValues: ids.map { ($0, String(weights[$0] ?? 1)) })
                }
            }
            Task {
                try? await Task.sleep(for: .milliseconds(300))
                if initialized && !itemized { amountFocused = true }
            }
        }
    }

    private func prepareAdjustmentValues() {
        guard let total = Money.parse(amount), total > 0, !people.isEmpty,
              let base = try? Ledger.split(total: total, people: people, mode: .equal, values: [:]) else { return }
        values = Dictionary(uniqueKeysWithValues: base.map { portion in
            let actual = original?.splits.first { $0.memberID == portion.memberID }?.amount ?? portion.amount
            return (portion.memberID, Money.input(actual - portion.amount))
        })
    }

    private func resetForAnother() {
        amount = ""
        title = ""
        notes = ""
        handled = false
        pending = false
        pendingNote = ""
        bill = ReceiptBill()
        photos = []
        itemized = false
        chargedText = ""
        rateText = ""
        quote = nil
        rateError = nil
        manualRate = false
        purchaseDate = Date()
        entryID = UUID().uuidString
        error = nil
        values = [:]
        payerText = [:]
        if let me = current.members.first(where: { $0.userID == session.userID }) ?? current.members.first {
            payers = [Payer(memberID: me.id, amount: 0)]
        } else {
            payers = []
        }
        amountFocused = true
    }

    // MARK: - Names

    private func personName(_ id: String) -> String {
        current.members.first { $0.id == id }?.name ?? "Someone"
    }

    private func displayName(_ id: String) -> String {
        guard let person = current.members.first(where: { $0.id == id }) else { return "Group member" }
        return person.userID == session.userID ? "You" : person.name
    }
}
