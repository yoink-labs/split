import SwiftUI

/// Summary card shown in a group when viewing from a specific member's POV.
struct GroupMemberPOVCard: View {
    let group: ExpenseGroup
    let entries: [LedgerEntry]
    let member: Person
    let currentUserID: String?
    let onClear: () -> Void
    @EnvironmentObject private var fx: FXStore

    private var isMe: Bool {
        member.userID != nil && member.userID == currentUserID
    }

    private func name(_ id: String) -> String {
        guard let person = group.members.first(where: { $0.id == id }) else { return "Member" }
        return person.userID != nil && person.userID == currentUserID ? "You" : person.name
    }

    /// "you" mid-sentence, otherwise the member's name.
    private func objectName(_ id: String) -> String {
        let value = name(id)
        return value == "You" ? "you" : value
    }

    var body: some View {
        let summary = MemberPerspective.summarize(
            group: group,
            entries: entries,
            member: member,
            homeCurrency: fx.home,
            project: fx.homeEntry
        )
        let net = fx.total(summary.balancesByCurrency, in: fx.home)
        let settled = summary.balancesByCurrency.values.allSatisfy { $0 == 0 }
        let prefix = summary.approximate ? "≈ " : ""
        let allUnpriced = summary.spendingCount > 0 && summary.excludedCount == summary.spendingCount
        let paidText = allUnpriced ? "Rate unavailable" : prefix + Money.display(summary.paid, fx.home)
        let shareText = allUnpriced ? "Rate unavailable" : prefix + Money.display(summary.share, fx.home)
        let netLabel = settled
            ? "Settled up"
            : !net.missing.isEmpty
                ? "Net balance"
                : net.amount > 0
                    ? (isMe ? "You’re owed" : "Owed")
                    : (isMe ? "You owe" : "Owes")
        let netText = settled
            ? "All square"
            : !net.missing.isEmpty
                ? "Rate unavailable"
                : (!net.quotes.isEmpty ? "≈ " : "") + Money.display(abs(net.amount), fx.home)
        let netTint: Color = settled || !net.missing.isEmpty || net.amount == 0
            ? Palette.ink
            : net.amount > 0 ? Palette.positive : Palette.negative
        let positiveCategories = summary.categories.filter { $0.amount > 0 }
        let categoryTotal = max(positiveCategories.reduce(Int64(0)) { $0 + $1.amount }, 1)

        Card {
            VStack(alignment: .leading, spacing: Spacing.m) {
                HStack(spacing: Spacing.s) {
                    Avatar(name: member.name, size: 32, avatarURL: member.avatarURL)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(isMe ? "Your view" : "\(member.name)’s view")
                            .font(.headline)
                            .foregroundStyle(Palette.ink)
                        Text("\(summary.spendingCount) \(summary.spendingCount == 1 ? "spending entry" : "spending entries") · Net of refunds")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: Spacing.xs)
                    Button("Everyone", action: onClear)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Palette.evergreen)
                        .frame(minHeight: HitTarget.minimum)
                }

                HStack(alignment: .top, spacing: Spacing.s) {
                    metricCell(label: isMe ? "You paid" : "Paid", value: paidText, tint: Palette.ink)
                    metricCell(label: isMe ? "Your share" : "Share", value: shareText, tint: Palette.ink)
                    metricCell(label: netLabel, value: netText, tint: netTint)
                }
                .padding(10)
                .background(Palette.raised, in: RoundedRectangle(cornerRadius: Radius.badge, style: .continuous))

                VStack(alignment: .leading, spacing: 6) {
                    Text("Pairwise balances")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                    if summary.owes.isEmpty && summary.owedBy.isEmpty {
                        Text(isMe ? "You’re all settled up in this group." : "\(member.name) is all settled up in this group.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    } else {
                        ForEach(summary.owes) { transfer in
                            HStack(spacing: 8) {
                                Text("\(isMe ? "You owe" : "\(member.name) owes") \(objectName(transfer.to))")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(Palette.ink)
                                    .lineLimit(1)
                                Spacer(minLength: 6)
                                VStack(alignment: .trailing, spacing: 1) {
                                    Text(Money.display(transfer.amount, transfer.currency))
                                        .font(.splitAmount(14))
                                        .foregroundStyle(Palette.negative)
                                    if transfer.currency != fx.home {
                                        Text(fx.homeDisplay(transfer.amount, currency: transfer.currency))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                .lineLimit(1)
                                .fixedSize()
                            }
                            .accessibilityElement(children: .combine)
                        }
                        ForEach(summary.owedBy) { transfer in
                            HStack(spacing: 8) {
                                Text("\(name(transfer.from)) \(name(transfer.from) == "You" ? "owe" : "owes") \(isMe ? "you" : member.name)")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(Palette.ink)
                                    .lineLimit(1)
                                Spacer(minLength: 6)
                                VStack(alignment: .trailing, spacing: 1) {
                                    Text(Money.display(transfer.amount, transfer.currency))
                                        .font(.splitAmount(14))
                                        .foregroundStyle(Palette.positive)
                                    if transfer.currency != fx.home {
                                        Text(fx.homeDisplay(transfer.amount, currency: transfer.currency))
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                .lineLimit(1)
                                .fixedSize()
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }

                if !positiveCategories.isEmpty {
                    Divider().overlay(Palette.line)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Spending by category")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ForEach(positiveCategories.prefix(5)) { item in
                            let meta = AnalyticsCategory.meta(item.category)
                            let pct = Int((item.amount * 100 + categoryTotal / 2) / categoryTotal)
                            VStack(spacing: 4) {
                                HStack(spacing: 6) {
                                    Image(systemName: meta.symbol)
                                        .font(.caption.weight(.semibold))
                                        .foregroundStyle(meta.tint)
                                        .frame(width: 16)
                                    Text(meta.label)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(Palette.ink)
                                        .lineLimit(1)
                                    Spacer(minLength: 4)
                                    Text("\(pct)%")
                                        .font(.caption.monospacedDigit())
                                        .foregroundStyle(.secondary)
                                    Text(prefix + Money.display(item.amount, fx.home))
                                        .font(.splitAmount(13))
                                        .foregroundStyle(Palette.ink)
                                        .lineLimit(1)
                                        .fixedSize()
                                }
                                ProportionBar(fraction: Double(item.amount) / Double(categoryTotal), tint: meta.tint, height: 4)
                            }
                        }
                    }
                }
            }
        }
    }

    private func metricCell(label: String, value: String, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text(value)
                .font(.splitAmount(15, weight: .semibold))
                .foregroundStyle(tint)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
