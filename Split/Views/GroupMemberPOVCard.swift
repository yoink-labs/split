import SwiftUI

/// The "View as" menu above a group's overview, transactions and ledger.
struct GroupViewAsMenu: View {
    let people: [Person]
    let active: Person?
    let currentUserID: String?
    @Binding var selection: String

    var body: some View {
        HStack(spacing: Spacing.xs) {
            Text("View as")
                .font(.footnote.weight(.medium))
                .foregroundStyle(.secondary)
            Menu {
                Picker("View as", selection: $selection) {
                    Text("Everyone").tag("")
                    ForEach(people) { person in
                        Text(person.isUser(currentUserID) ? "\(person.name) (You)" : person.name)
                            .tag(person.id)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    if let active {
                        Avatar(name: active.name, size: 20, avatarURL: active.avatarURL)
                    } else {
                        Image(systemName: "person.2")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    Text(active?.name ?? "Everyone")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.secondary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .frame(minHeight: 34)
                .background(Capsule().fill(active == nil ? Palette.raised : Palette.lime.opacity(0.35)))
                .overlay(Capsule().stroke(active == nil ? Palette.line : Palette.evergreen.opacity(0.4)))
            }
            .accessibilityIdentifier("group-view-as")
            Spacer(minLength: 0)
        }
    }
}

/// Summary card shown in a group when viewing from a specific member's POV.
struct GroupMemberPOVCard: View {
    let group: ExpenseGroup
    let entries: [LedgerEntry]
    let member: Person
    let currentUserID: String?
    let onClear: () -> Void
    @EnvironmentObject private var fx: FXStore

    private var isMe: Bool { member.isUser(currentUserID) }

    private func name(_ id: String) -> String {
        guard let person = group.members.first(where: { $0.id == id }) else { return "Member" }
        return person.isUser(currentUserID) ? "You" : person.name
    }

    var body: some View {
        let summary = MemberPerspective.summarize(
            group: group,
            entries: entries,
            member: member,
            homeCurrency: fx.home,
            project: fx.homeEntry
        )
        let report = summary.report
        let net = fx.total(summary.balancesByCurrency, in: fx.home)
        let settled = summary.balancesByCurrency.isEmpty
        let prefix = report.estimated ? "≈ " : ""
        let allUnpriced = !report.rows.isEmpty && report.priced.isEmpty
        let paidText = allUnpriced ? "Rate unavailable" : prefix + Money.display(summary.paid, fx.home)
        let shareText = allUnpriced ? "Rate unavailable" : prefix + Money.display(summary.share, fx.home)
        let netKnown = !settled && net.missing.isEmpty && net.amount != 0
        let netLabel = settled
            ? "Settled up"
            : !netKnown
                ? "Net balance"
                : net.amount > 0
                    ? (isMe ? "You’re owed" : "Owed")
                    : (isMe ? "You owe" : "Owes")
        let netText = settled
            ? "All square"
            : !net.missing.isEmpty
                ? "Rate unavailable"
                : (!net.quotes.isEmpty ? "≈ " : "") + Money.display(abs(net.amount), fx.home)
        let netTint: Color = !netKnown ? Palette.ink : net.amount > 0 ? Palette.positive : Palette.negative
        let categories = report.categories.filter { $0.amount > 0 }
        let categoryTotal = max(categories.reduce(Int64(0)) { $0 + $1.amount }, 1)
        let count = report.rows.count
        let subtitle = "\(count) \(count == 1 ? "spending entry" : "spending entries") · Net of refunds"
            + (report.excluded > 0 ? " · \(report.excluded) without a rate" : "")

        Card {
            VStack(alignment: .leading, spacing: Spacing.m) {
                HStack(spacing: Spacing.s) {
                    Avatar(name: member.name, size: 32, avatarURL: member.avatarURL)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(isMe ? "Your view" : "\(member.name)’s view")
                            .font(.headline)
                            .foregroundStyle(Palette.ink)
                        Text(subtitle)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    Spacer(minLength: Spacing.xs)
                    Button("Everyone", action: onClear)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Palette.evergreen)
                        .frame(minHeight: HitTarget.minimum)
                        .accessibilityLabel("View as everyone")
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
                            let to = name(transfer.to)
                            transferRow("\(isMe ? "You owe" : "\(member.name) owes") \(to == "You" ? "you" : to)",
                                        transfer, tint: Palette.negative)
                        }
                        ForEach(summary.owedBy) { transfer in
                            let from = name(transfer.from)
                            transferRow("\(from) \(from == "You" ? "owe" : "owes") \(isMe ? "you" : member.name)",
                                        transfer, tint: Palette.positive)
                        }
                    }
                }

                if !categories.isEmpty {
                    Divider().overlay(Palette.line)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Spending by category")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        ForEach(categories.prefix(5)) { item in
                            CategoryShareRow(category: item.id, amount: item.amount, fraction: Double(item.amount) / Double(categoryTotal),
                                             percent: item.percent, approximate: report.estimated)
                        }
                    }
                }
            }
        }
    }

    private func transferRow(_ label: String, _ transfer: Transfer, tint: Color) -> some View {
        HStack(spacing: 8) {
            Text(label)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
            Spacer(minLength: 6)
            VStack(alignment: .trailing, spacing: 1) {
                Text(Money.display(transfer.amount, transfer.currency))
                    .font(.splitAmount(14))
                    .foregroundStyle(tint)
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

/// One category line with its amount and a proportion bar, shared by the overview and view-as cards.
struct CategoryShareRow: View {
    let category: String
    let amount: Int64
    let fraction: Double
    var percent: Int? = nil
    var approximate = false
    @EnvironmentObject private var fx: FXStore

    var body: some View {
        let meta = AnalyticsCategory.meta(category)
        VStack(spacing: 4) {
            HStack(spacing: 6) {
                Image(systemName: meta.symbol).font(.caption.weight(.semibold)).foregroundStyle(meta.tint).frame(width: 16)
                Text(meta.label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1)
                Spacer(minLength: 4)
                if let percent {
                    Text("\(percent)%").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
                Text((approximate ? "≈ " : "") + Money.display(amount, fx.home))
                    .font(.splitAmount(13)).foregroundStyle(Palette.ink).lineLimit(1).fixedSize()
            }
            ProportionBar(fraction: fraction, tint: meta.tint, height: 4)
        }
    }
}
