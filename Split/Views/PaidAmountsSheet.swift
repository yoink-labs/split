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

    private var settled: LedgerEntry { entry.settling }
    /// With one payer, everyone else's amount is what they sent that person, who covers the rest.
    private var payer: String? { settled.allPayers.count == 1 ? settled.allPayers.first?.memberID : nil }
    private var starting: [(id: String, amount: Int64)] {
        if let recorded = Ledger.handledProgress(entry, assumingHandled: true) {
            return recorded.map { ($0.memberID, max($0.alreadyPaid, 0)) }
        }
        var seen = Set<String>()
        return (settled.allPayers.map(\.memberID) + settled.splits.map(\.memberID)).filter { seen.insert($0).inserted }
            .map { id in (id, settled.splits.first { $0.memberID == id }?.amount ?? 0) }
    }
    private var people: [String] { starting.map(\.id).filter { $0 != payer } }
    private var total: Int64? {
        people.reduce(Int64?(0)) { sum, id in
            guard let sum, let value = Money.parse(amounts[id] ?? "") else { return nil }
            return sum + value
        }
    }
    private var problem: String? {
        guard let total else { return "Enter an amount for each person." }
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
                    amounts = Dictionary(uniqueKeysWithValues: starting.map { ($0.id, Money.input($0.amount)) })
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
            let paid = Dictionary(uniqueKeysWithValues: people.compactMap { id in Money.parse(amounts[id] ?? "").map { (id, $0) } })
            if entry.isHandled { try await store.setHandledBaseline(entry, paid: paid) }
            else { try await store.setHandled(entry, handled: true, paid: paid) }
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
