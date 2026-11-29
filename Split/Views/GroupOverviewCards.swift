import Charts
import SwiftUI

/// Where the group's money went: a small donut with the top categories and
/// their share bars, the same reading as the web overview.
struct GroupCategoryCard: View {
    let entries: [LedgerEntry]
    var open: () -> Void
    @EnvironmentObject private var fx: FXStore

    var body: some View {
        let spending = entries.filter(\.isSpending)
        let projected = spending.compactMap(fx.homeEntry)
        let totals = Analytics.categories(projected, currency: fx.home).filter { $0.amount > 0 }
        let total = max(totals.reduce(0) { $0 + $1.amount }, 1)
        let approximate = spending.contains { $0.currency != fx.home }
        Button(action: open) {
            VStack(alignment: .leading, spacing: Spacing.s) {
                HStack {
                    Text("Spending by category").font(.headline).foregroundStyle(Palette.ink)
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
                }
                if totals.isEmpty {
                    Text("No spending yet").font(.subheadline).foregroundStyle(.secondary)
                } else {
                    HStack(alignment: .center, spacing: Spacing.m) {
                        Chart(totals.prefix(8)) { item in
                            SectorMark(angle: .value("Spent", Double(item.amount)), innerRadius: .ratio(0.66), angularInset: 1.5)
                                .cornerRadius(3)
                                .foregroundStyle(AnalyticsCategory.meta(item.category).tint)
                        }
                        .chartBackground { _ in
                            VStack(spacing: 0) {
                                Text("\(totals.count)").font(.splitAmount(18, weight: .bold)).foregroundStyle(Palette.ink)
                                Text(totals.count == 1 ? "category" : "categories").font(.caption2).foregroundStyle(.secondary)
                            }
                        }
                        .frame(width: 104, height: 104)
                        .accessibilityHidden(true)
                        VStack(spacing: 9) {
                            ForEach(totals.prefix(4)) { item in
                                let meta = AnalyticsCategory.meta(item.category)
                                VStack(spacing: 4) {
                                    HStack(spacing: 6) {
                                        Image(systemName: meta.symbol).font(.caption.weight(.semibold)).foregroundStyle(meta.tint).frame(width: 16)
                                        Text(meta.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                                        Spacer(minLength: 4)
                                        Text((approximate ? "≈ " : "") + Money.display(item.amount, fx.home))
                                            .font(.splitAmount(13)).foregroundStyle(Palette.ink).lineLimit(1).fixedSize()
                                    }
                                    ProportionBar(fraction: Double(item.amount) / Double(total), tint: meta.tint, height: 4)
                                }
                            }
                        }
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Palette.card, in: RoundedRectangle(cornerRadius: Radius.card))
            .overlay(RoundedRectangle(cornerRadius: Radius.card).strokeBorder(Palette.line))
            .contentShape(RoundedRectangle(cornerRadius: Radius.card))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens group analytics")
    }
}

/// The fewest payments that square the group, shown on the overview so the
/// next step is visible without opening Settle up.
struct GroupTransfersCard: View {
    let group: ExpenseGroup
    let entries: [LedgerEntry]
    let currentUserID: String?
    var settle: () -> Void
    @EnvironmentObject private var fx: FXStore

    private func name(_ id: String) -> String {
        let person = group.members.first { $0.id == id }
        return person?.userID == currentUserID && currentUserID != nil ? "You" : (person?.name ?? "Member")
    }

    var body: some View {
        let currencies = Analytics.currencies(in: group, entries: entries)
        let mine = Set(group.members.filter { $0.userID != nil && $0.userID == currentUserID }.map(\.id))
        let transfers = currencies.flatMap { currency -> [Transfer] in
            let values = Ledger.balances(entries, currency: currency)
            return group.simplify == false ? Ledger.directPlan(values, currency: currency) : Ledger.plan(values, currency: currency)
        }
        .map { (transfer: $0, mine: mine.contains($0.from) || mine.contains($0.to), home: fx.total([$0.currency: $0.amount], in: fx.home).amount) }
        .sorted { ($0.mine ? 1 : 0, $0.home) > ($1.mine ? 1 : 0, $1.home) }
        .map(\.transfer)
        VStack(alignment: .leading, spacing: Spacing.s) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Who owes whom").font(.headline).foregroundStyle(Palette.ink)
                    Text(transfers.isEmpty ? "Everyone’s square" : transfers.count == 1 ? "1 payment settles everything" : "\(transfers.count) payments settle everything")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if !transfers.isEmpty {
                    Button("Settle up", action: settle)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Palette.evergreen)
                        .frame(minHeight: HitTarget.minimum)
                }
            }
            ForEach(Array(transfers.prefix(4).enumerated()), id: \.element.id) { index, transfer in
                if index > 0 { RowDivider(inset: 0) }
                HStack(spacing: 8) {
                    Avatar(name: name(transfer.from), size: 26, avatarURL: group.members.first { $0.id == transfer.from }?.avatarURL)
                    Text(name(transfer.from)).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                    Image(systemName: "arrow.right").font(.caption.weight(.bold)).foregroundStyle(.tertiary)
                    Text(name(transfer.to)).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                    Spacer(minLength: 6)
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(Money.display(transfer.amount, transfer.currency))
                            .font(.splitAmount(14)).foregroundStyle(Palette.ink)
                        if transfer.currency != fx.home {
                            Text(fx.homeDisplay(transfer.amount, currency: transfer.currency))
                                .font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    .lineLimit(1).fixedSize()
                }
                .frame(minHeight: 34)
                .accessibilityElement(children: .combine)
            }
            if transfers.count > 4 {
                Text("+\(transfers.count - 4) more").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Radius.card).strokeBorder(Palette.line))
    }
}
