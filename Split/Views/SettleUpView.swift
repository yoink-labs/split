import SwiftUI

struct SettleUpView: View {
    var group: ExpenseGroup
    var transfer: Transfer? = nil
    var embedded = false
    @EnvironmentObject private var store: ExpenseStore
    @EnvironmentObject private var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var paymentID = UUID().uuidString
    @State private var paymentDate = ViewerDate.paymentStamp(.now, in: .current)
    @State private var from = ""
    @State private var to = ""
    @State private var amount = ""
    @State private var currency = ""
    @State private var note = ""
    @State private var error: String?
    @State private var saving = false
    @State private var initialized = false
    @State private var payQuote: FXQuote?
    @State private var payRateText = ""
    @State private var payManual = false
    @State private var payRateError: String?
    @State private var confirmingPending = false
    @EnvironmentObject private var fx: FXStore
    /// The currency this payment settles, and the pending entries that may still change it.
    private var settleCurrency: String { converts ? currentGroup.currency : currency }
    private var pendingForPayment: [LedgerEntry] { Ledger.pendingEntries(entries, currency: settleCurrency) }

    /// Paying in a currency the group has no balances in converts the payment to the group currency.
    private var converts: Bool { !currency.isEmpty && currency != currentGroup.currency && !currencies.contains(currency) }
    private var payExchange: Exchange? {
        guard converts else { return nil }
        if payManual { return Exchange.units(payRateText).map { Exchange(target: currentGroup.currency, rateE8: $0, date: String(paymentDate.prefix(10)), source: "Manual") } }
        guard payQuote?.base == currency, payQuote?.quote == currentGroup.currency else { return nil }
        return payQuote?.exchange
    }

    private var entries: [LedgerEntry] { store.entries(in: store.group(group.id) ?? group) }
    private var currentGroup: ExpenseGroup { store.group(group.id) ?? group }
    private var currencies: [String] { Analytics.currencies(in: currentGroup, entries: entries) }
    private var suggestions: [Transfer] {
        currencies.flatMap { currency in
            let values = Ledger.balances(entries, currency: currency)
            return currentGroup.simplify == false
                ? Ledger.directPlan(values, currency: currency)
                : Ledger.plan(values, currency: currency)
        }.filter { transfer in transfer.from == from && activeMembers.contains { $0.id == transfer.to } }
    }
    private var me: Person? { Analytics.me(in: currentGroup, userID: session.userID) }
    private var recipient: Person? { currentGroup.members.first { $0.id == to } }
    private var payer: Person? { currentGroup.members.first { $0.id == from } }
    private var activeMembers: [Person] { currentGroup.members.filter { $0.removed != true } }

    var body: some View {
        Group {
            if embedded { content } else { NavigationStack { content } }
        }
    }

    private var content: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                PendingSettlementsView(groupID: group.id)
                if !pendingForPayment.isEmpty {
                    Card {
                        VStack(alignment: .leading, spacing: 6) {
                            PendingBadge(note: nil)
                            Text("\(pendingForPayment.count) pending \(pendingForPayment.count == 1 ? "entry" : "entries") in \(settleCurrency) may still change. These suggestions include them.")
                                .font(.subheadline).foregroundStyle(Palette.ink)
                                .fixedSize(horizontal: false, vertical: true)
                            ForEach(pendingForPayment) { entry in
                                Text("• \(entry.title)\(entry.pendingNote.map { " — " + $0 } ?? "")")
                                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            }
                        }
                    }
                    .accessibilityIdentifier("settle-pending-warning")
                }
                if suggestions.isEmpty && transfer == nil {
                    Card {
                        HStack(spacing: 12) {
                            Image(systemName: "checkmark.seal.fill").foregroundStyle(Palette.evergreen)
                            Text("No suggested payments for this payer.").font(.subheadline.weight(.medium))
                            Spacer()
                        }
                    }
                }
                if let transfer {
                    Card {
                        HStack(spacing: 10) {
                            Text("\(name(transfer.from)) pays \(name(transfer.to))").font(.headline).foregroundStyle(Palette.ink)
                            Spacer()
                            Text(Money.display(transfer.amount, transfer.currency)).font(.splitAmount(16))
                        }
                    }
                }
                if transfer == nil && !suggestions.isEmpty {
                    suggestionsCard
                }
                formCard
                if let error { InlineError(text: error) }
                Button { save() } label: {
                    Label(saving ? "Reporting…" : "Report payment", systemImage: "checkmark")
                }
                .buttonStyle(SolidButton())
                .disabled(saving || from.isEmpty || to.isEmpty)
                Text("Balances update immediately. The recipient or group creator can approve or reverse the payment.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .center)
            }
            .padding(16)
            .frame(maxWidth: 620)
            .frame(maxWidth: .infinity)
        }
        .background(AppBackground())
        .navigationTitle("Settle up")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if !embedded {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .onAppear(perform: initialize)
        .onChange(of: group.id) { _, _ in initialize() }
        .alert("Settle up while entries are pending?", isPresented: $confirmingPending) {
            Button("Settle anyway") { save(acknowledgedPending: true) }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("\(pendingForPayment.count) pending \(pendingForPayment.count == 1 ? "entry" : "entries") (\(Money.display(pendingForPayment.reduce(0) { $0 + $1.settling.signedAmount }, settleCurrency))) may still change. If one is refunded or adjusted later, balances will move again.")
        }
    }

    private var formCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 14) {
                if transfer == nil {
                    HStack(spacing: Spacing.s) {
                        Menu {
                            Picker("Paid by", selection: $from) {
                                ForEach(activeMembers) { member in
                                    Text(member.name).tag(member.id)
                                }
                            }
                        } label: {
                            personChip(payer)
                        }
                        .onChange(of: from) { _, payer in
                            if to == payer { to = activeMembers.first { $0.id != payer }?.id ?? "" }
                        }
                        .accessibilityLabel("Paid by")
                        .accessibilityValue(payer?.name ?? "Nobody chosen")
                        Image(systemName: "arrow.right")
                            .font(.headline)
                            .foregroundStyle(Palette.evergreen)
                            .frame(maxWidth: .infinity)
                            .accessibilityHidden(true)
                        Menu {
                            Picker("Who gets it?", selection: $to) {
                                ForEach(activeMembers.filter { $0.id != from }) { member in
                                    Text(member.name).tag(member.id)
                                }
                            }
                        } label: {
                            personChip(recipient)
                        }
                        .accessibilityLabel("Who gets it?")
                        .accessibilityValue(recipient?.name ?? "Nobody chosen")
                    }
                    .padding(.vertical, Spacing.xxs)
                }
                Divider().overlay(Palette.line)
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    TextField("0.00", text: $amount)
                        .font(.splitAmount(28))
                        .keyboardType(.decimalPad)
                        .accessibilityLabel("Payment amount")
                        .accessibilityIdentifier("settle-amount")
                    Picker("Currency", selection: $currency) {
                        ForEach(Money.currencies, id: \.self) { Text($0).tag($0) }
                    }
                    .labelsHidden()
                    .accessibilityLabel("Currency")
                }
                if currency != fx.home, let paid = Money.parse(amount), paid > 0 {
                    Text(fx.homeDisplay(paid, currency: currency))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                if converts { paymentConversion }
                TextField("Note (optional)", text: $note, axis: .vertical)
                    .lineLimit(1...3)
                    .accessibilityLabel("Payment note")
                    .accessibilityIdentifier("settle-note")
                if let recipient, payer?.isUser(session.userID) == true {
                    PaymentActions(member: recipient, currency: currency, amount: amount)
                }
            }
        }
    }

    /// Avatar over name, used for both ends of the payment so the row reads symmetrically.
    private func personChip(_ person: Person?) -> some View {
        VStack(spacing: 4) {
            Avatar(name: person?.name ?? "?", size: 44)
            HStack(spacing: 3) {
                Text(person?.name ?? "Choose").font(.caption.weight(.semibold)).lineLimit(1)
                Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.bold))
            }
            .foregroundStyle(Palette.ink)
        }
        .frame(minWidth: 64, maxWidth: 180)
        .contentShape(Rectangle())
    }

    private var paymentConversion: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let exchange = payExchange {
                let converted = Money.parse(amount).flatMap { FXMath.convert($0, rateE8: exchange.rateE8) }
                Text("≈ " + (converted.map { Money.display($0, currentGroup.currency) } ?? currentGroup.currency + " —"))
                    .font(.splitAmount(17, weight: .semibold))
                    .foregroundStyle(Palette.ink)
                Text("at 1 \(currency) = \(FXMath.rateText(exchange.rateE8)) \(currentGroup.currency) (\(exchange.source == "Manual" ? "your rate" : exchange.source == "BCRA" ? "BCRA official" : "Frankfurter"), \(FXQuote.shortDay(exchange.date))). Settles \(currentGroup.currency) balances.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            } else if let payRateError, !payManual {
                Text(payRateError).font(.caption).foregroundStyle(Palette.coral)
            } else if !payManual {
                HStack(spacing: 8) { ProgressView(); Text("Getting today’s rate…").font(.caption).foregroundStyle(.secondary) }
            }
            if payManual {
                HStack {
                    Text("1 \(currency) =").font(.subheadline).foregroundStyle(.secondary)
                    TextField("Rate", text: $payRateText).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                        .accessibilityLabel("Exchange rate, one \(currency) in \(currentGroup.currency)")
                    Text(currentGroup.currency).font(.subheadline).foregroundStyle(.secondary)
                }
            }
            Button(payManual ? "Use published rate" : "Edit rate") {
                if !payManual, let payQuote { payRateText = NSDecimalNumber(decimal: payQuote.exchange.rate).stringValue }
                payManual.toggle()
            }
            .font(.caption.weight(.semibold))
        }
        .task(id: [currency, fx.home]) { await fx.refresh(currencies: [currency], into: fx.home) }
        .task(id: currency) {
            payQuote = nil; payRateError = nil; payManual = false; payRateText = ""
            guard converts else { return }
            do {
                let quote = try await fx.quote(base: currency, target: currentGroup.currency, date: String(paymentDate.prefix(10)))
                guard !Task.isCancelled else { return }
                payQuote = quote
            } catch {
                guard !Task.isCancelled else { return }
                payRateError = "No published rate right now. Edit the rate to enter your own."
            }
        }
    }

    private var suggestionsCard: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            SectionHeader(title: "Suggested")
            Card(padding: 0) {
                ForEach(suggestions) { suggestion in
                    let chosen = to == suggestion.to && currency == suggestion.currency && Money.parse(amount) == suggestion.amount
                    Button { withAnimation(.snappy) { apply(suggestion) } } label: {
                        HStack(spacing: Spacing.s) {
                            Avatar(name: name(suggestion.to), size: 36)
                            Text("Pay \(name(suggestion.to))")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Palette.ink)
                                .lineLimit(1)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Text(Money.display(suggestion.amount, suggestion.currency))
                                .font(.splitAmount(15))
                                .foregroundStyle(Palette.ink)
                                .fixedSize()
                            Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                                .font(.title3)
                                .foregroundStyle(chosen ? Palette.evergreen : Color.secondary.opacity(0.5))
                                .contentTransition(.symbolEffect(.replace))
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, Spacing.m)
                        .padding(.vertical, 10)
                        .frame(minHeight: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(chosen ? .isSelected : [])
                    if suggestion.id != suggestions.last?.id { RowDivider(inset: Spacing.m + 36 + Spacing.s) }
                }
            }
        }
    }

    private func initialize() {
        guard !initialized else { return }
        initialized = true
        from = transfer?.from ?? me?.id ?? ""
        currency = transfer?.currency ?? group.currency
        to = transfer?.to ?? activeMembers.first { $0.id != from }?.id ?? ""
        if let transfer { amount = Money.input(transfer.amount) }
        else if let suggestion = suggestions.first {
            amount = Money.input(suggestion.amount)
            to = suggestion.to; currency = suggestion.currency
        }
    }

    private func apply(_ suggestion: Transfer) {
        to = suggestion.to; amount = Money.input(suggestion.amount); currency = suggestion.currency; error = nil
    }

    private func name(_ id: String) -> String {
        let person = currentGroup.members.first { $0.id == id }
        return person?.userID == session.userID ? "You" : (person?.name ?? "Member")
    }

    private func save(acknowledgedPending: Bool = false) {
        guard !saving else { return }
        guard from != to else { error = "Choose two different people."; return }
        guard let value = Money.parse(amount), value > 0 else { error = "Enter a payment greater than zero."; return }
        guard activeMembers.contains(where: { $0.id == from }), activeMembers.contains(where: { $0.id == to }) else {
            error = "Choose both people."; return
        }
        if converts && payExchange == nil { error = "Wait for the rate, or edit it to enter your own."; return }
        let credited: Int64
        do { credited = try payExchange?.convertedAmount(value) ?? value }
        catch { self.error = error.localizedDescription; return }
        guard credited > 0 else { error = "Check the amount and exchange rate."; return }
        if let transfer {
            guard from == transfer.from, to == transfer.to, settleCurrency == transfer.currency else {
                error = "Use the suggested people and balance currency, or report a separate payment from Settle up."
                return
            }
            guard let current = suggestions.first(where: { $0.to == to && $0.currency == settleCurrency }) else {
                error = "This suggestion has changed. Reopen balances to see the latest payments."
                return
            }
            let limit = min(transfer.amount, current.amount)
            guard credited <= limit else {
                error = "Enter a payment up to \(Money.display(limit, transfer.currency))."
                return
            }
        }
        if !acknowledgedPending && !pendingForPayment.isEmpty { confirmingPending = true; return }
        saving = true; error = nil
        let cleanNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let entry = LedgerEntry(
            id: paymentID,
            groupID: group.id,
            title: "Settle-up payment",
            amount: value,
            currency: currency,
            paidBy: from,
            splits: [Portion(memberID: to, amount: value)],
            kind: "settlement",
            splitMode: .exact,
            createdAt: paymentDate,
            notes: cleanNote.isEmpty ? nil : cleanNote
        )
        var payment = entry
        payment.exchange = payExchange
        Task {
            defer { saving = false }
            do { try await store.requestSettlement(payment); dismiss() }
            catch { self.error = error.localizedDescription }
        }
    }
}
