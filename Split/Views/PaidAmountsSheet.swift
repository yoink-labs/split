import SwiftUI

/// Confirms what each person already paid before an expense is marked handled, or corrects it
/// afterwards. It starts from the amounts on record, or from the current shares when there are none.
struct PaidAmountsSheet: View {
    var entry: LedgerEntry
    @EnvironmentObject private var store: ExpenseStore
    @Environment(\.dismiss) private var dismiss
    @State private var amounts: [String: String] = [:]
    @State private var saving = false
    @State private var error: String?

    /// The people the step asks about. With one payer that is everyone else: their amount is what
    /// they sent the payer, who covers the rest. Empty when the payer is the only person involved.
    static func people(for entry: LedgerEntry) -> [String] {
        let payers = entry.settling.allPayers
        let payer = payers.count == 1 ? payers.first?.memberID : nil
        return Ledger.paidStartingAmounts(entry).map(\.id).filter { $0 != payer }
    }

    private var settled: LedgerEntry { entry.settling }
    private var payer: String? { settled.allPayers.count == 1 ? settled.allPayers.first?.memberID : nil }
    private var people: [String] { Self.people(for: entry) }
    /// An empty field counts as nothing paid, as it does on the web.
    private func amount(_ id: String) -> Int64? {
        let text = (amounts[id] ?? "").trimmingCharacters(in: .whitespaces)
        return text.isEmpty ? 0 : Money.parse(text)
    }
    private var total: Int64? {
        people.reduce(Int64?(0)) { sum, id in
            guard let sum, let value = amount(id) else { return nil }
            return sum + value
        }
    }
    private var problem: String? {
        guard let total else { return "Enter amounts with up to two decimal places." }
        if payer != nil { return total > settled.amount ? "These amounts are more than the total." : nil }
        return total == settled.amount ? nil : "These amounts must add up to \(Money.display(settled.amount, settled.currency))."
    }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section {
                        ForEach(people, id: \.self) { id in
                            HStack {
                                Text(name(id))
                                Spacer()
                                TextField("0.00", text: Binding(get: { amounts[id] ?? "" }, set: { amounts[id] = $0 }))
                                    .keyboardType(.decimalPad)
                                    .multilineTextAlignment(.trailing)
                                    .font(.splitAmount(15))
                                    .frame(maxWidth: 120)
                                    .accessibilityLabel("Amount already paid by \(name(id))")
                                    .accessibilityIdentifier("paid-amount-\(id)")
                                Text(settled.currency).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    } header: {
                        Text("Already paid")
                    } footer: {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Split will only count the difference from each person's share.")
                            if let problem {
                                Text(problem).foregroundStyle(Palette.negative)
                            } else if let payer, let total {
                                Text("\(name(payer)) paid the bill and covers the remaining \(Money.display(settled.amount - total, settled.currency)).")
                            }
                        }
                    }
                    if let error { Section { InlineError(text: error) } }
                }
                .listRowBackground(Palette.card)
            }
            .scrollContentBackground(.hidden)
            .background(AppBackground())
            .navigationTitle(entry.isHandled ? "What was paid" : "Mark as handled")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(entry.isHandled ? "Save" : "Confirm") { Task { await save() } }
                        .disabled(saving || problem != nil)
                        .accessibilityIdentifier("paid-amounts-confirm")
                }
            }
            .onAppear {
                if amounts.isEmpty {
                    amounts = Dictionary(uniqueKeysWithValues: Ledger.paidStartingAmounts(entry).map { ($0.id, Money.input($0.amount)) })
                }
            }
        }
    }

    private func name(_ id: String) -> String {
        store.group(entry.groupID)?.members.first { $0.id == id }?.name ?? "Someone"
    }

    private func save() async {
        saving = true
        error = nil
        defer { saving = false }
        do {
            let paid = Dictionary(uniqueKeysWithValues: people.compactMap { id in amount(id).map { (id, $0) } })
            if entry.isHandled { try await store.setHandledBaseline(entry, paid: paid) }
            else { try await store.setHandled(entry, handled: true, paid: paid) }
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// What each person paid outside Split, their share now, and what is left, on a handled expense.
struct HandledProgressCard: View {
    var progress: [HandledProgress]
    var currency: String
    var meID: String?
    var name: (String) -> String

    var body: some View {
        Card {
            VStack(alignment: .leading, spacing: Spacing.s) {
                SectionHeader(title: "Already paid outside Split", subtitle: "Only the difference from each share counts")
                ForEach(progress) { line in
                    // Not a LedgerRow: that row is a navigation target with a chevron, and these lines go nowhere.
                    HStack(spacing: Spacing.s) {
                        Avatar(name: name(line.memberID), size: 32)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.memberID == meID ? "You" : name(line.memberID))
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Palette.ink)
                            Text("Paid \(Money.display(line.alreadyPaid, currency)) · share \(Money.display(line.share, currency))")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Text(line.differenceText(currency: currency, isMe: line.memberID == meID))
                            .font(.splitAmount(14))
                            .foregroundStyle(line.difference > 0 ? Palette.negative : line.difference < 0 ? Palette.positive : .secondary)
                    }
                    .frame(minHeight: 40)
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .accessibilityIdentifier("entry-paid-progress")
    }
}
