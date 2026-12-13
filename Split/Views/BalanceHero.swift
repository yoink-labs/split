import SwiftUI

/// Zero after conversion can still mean there are payments left to make.
func balanceTitle(net: Int64, settled: Bool, missingRates: Bool, positive: String = "You’re owed") -> String {
    if settled { return "All square" }
    if missingRates || net == 0 { return "Net balance" }
    return net > 0 ? positive : "You owe"
}

struct BalanceHero: View {
    let owed: [String: Int64]
    let owe: [String: Int64]
    var groupCount: Int = 0
    var people: [PersonBalance] = []
    var reminder: String? = nil

    @EnvironmentObject private var fx: FXStore
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var width: CGFloat = 0

    private var wide: Bool { width >= 620 && !typeSize.isAccessibilitySize }

    var body: some View {
        let target = fx.home
        let incoming = fx.total(owed, in: target)
        let outgoing = fx.total(owe, in: target)
        let incomingApproximate = owed.keys.contains { $0 != target }
        let outgoingApproximate = owe.keys.contains { $0 != target }
        let approximate = incomingApproximate || outgoingApproximate
        let missingRates = !incoming.missing.isEmpty || !outgoing.missing.isEmpty
        let net = incoming.amount - outgoing.amount
        let settled = owed.values.allSatisfy { $0 == 0 } && owe.values.allSatisfy { $0 == 0 }

        let headline = VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: Spacing.xs) {
                Text(balanceTitle(net: net, settled: settled, missingRates: missingRates))
                    .font(.headline)
                    .foregroundStyle(Palette.onHero)
                if groupCount > 0 {
                    Text("\(groupCount) \(groupCount == 1 ? "group" : "groups")")
                        .font(.caption.weight(.semibold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Palette.onHero.opacity(0.10), in: Capsule())
                        .foregroundStyle(Palette.onHero.opacity(0.75))
                }
            }
            if missingRates {
                Text(fx.refreshing ? "Getting exchange rates…" : "Some exchange rates are unavailable")
                    .font(.splitDisplay(wide ? 26 : 22))
                    .foregroundStyle(Palette.onHero)
            } else {
                MoneyText(minor: abs(net), currency: target, size: wide ? 58 : 46, approximate: approximate)
                    .foregroundStyle(net < 0 ? Palette.heroNegative : Palette.lime)
                    .contentTransition(.numericText())
            }
            if approximate, !missingRates {
                Text(fx.offline ? "In \(target), at saved rates" : "In \(target), at today’s rates")
                    .font(.caption)
                    .foregroundStyle(Palette.onHero.opacity(0.55))
            }
        }
        .accessibilityElement(children: .combine)

        let detail = VStack(alignment: .leading, spacing: wide ? 14 : 12) {
            if incoming.amount > 0 || outgoing.amount > 0 {
                balanceBar(incoming: incoming.amount, outgoing: outgoing.amount)
                HStack(alignment: .top, spacing: Spacing.m) {
                    legend("Owed to you", amount: incoming.missing.isEmpty ? incoming.amount : nil, approximate: incomingApproximate, tint: Palette.lime)
                    legend("You owe", amount: outgoing.missing.isEmpty ? outgoing.amount : nil, approximate: outgoingApproximate, tint: Palette.heroNegative)
                }
            }
            if !people.isEmpty { peopleRow }
        }

        Group {
            if wide {
                HStack(alignment: .center, spacing: Spacing.xl) {
                    headline.frame(maxWidth: .infinity, alignment: .leading)
                    detail.frame(maxWidth: 380, alignment: .leading)
                }
            } else {
                VStack(alignment: .leading, spacing: 18) {
                    headline
                    detail
                }
            }
        }
        .padding(wide ? 26 : 20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            ZStack(alignment: .topTrailing) {
                LinearGradient(colors: [Palette.hero, Palette.hero.opacity(0.9)], startPoint: .topLeading, endPoint: .bottomTrailing)
                Circle()
                    .fill(RadialGradient(colors: [(net < 0 ? Palette.heroNegative : Palette.lime).opacity(0.16), .clear], center: .center, startRadius: 0, endRadius: 220))
                    .frame(width: 440, height: 440)
                    .offset(x: 160, y: -220)
                    .allowsHitTesting(false)
            }
        )
        .clipShape(RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous).strokeBorder(Palette.lime.opacity(0.14)))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    /// Owed to you against what you owe, as one split capsule.
    private func balanceBar(incoming: Int64, outgoing: Int64) -> some View {
        let total = max(Double(incoming + outgoing), 1)
        return GeometryReader { proxy in
            let gap: CGFloat = incoming > 0 && outgoing > 0 ? 4 : 0
            let available = proxy.size.width - gap
            let inWidth = max(incoming > 0 ? 6 : 0, available * Double(incoming) / total)
            HStack(spacing: gap) {
                if incoming > 0 { Capsule().fill(Palette.lime).frame(width: min(inWidth, available)) }
                if outgoing > 0 { Capsule().fill(Palette.heroNegative) }
            }
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }

    private func legend(_ title: String, amount: Int64?, approximate: Bool, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 6) {
                Circle().fill(tint).frame(width: 7, height: 7)
                Text(title).font(.caption).foregroundStyle(Palette.onHero.opacity(0.65))
            }
            if let amount {
                MoneyText(minor: amount, currency: fx.home, size: 22, weight: .semibold, approximate: approximate)
                    .foregroundStyle(Palette.onHero)
            } else {
                Text("Unavailable").font(.subheadline).foregroundStyle(Palette.onHero.opacity(0.7))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var peopleRow: some View {
        HStack(spacing: Spacing.s) {
            AvatarStack(names: people.map(\.name), size: 30, limit: width < 440 ? 3 : 4, tint: Palette.lime)
            Text(width < 440 ? "\(people.count) open" : "\(people.count) open \(people.count == 1 ? "balance" : "balances")")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.onHero.opacity(0.85))
                .lineLimit(1)
                .minimumScaleFactor(0.85)
            Spacer(minLength: Spacing.xs)
            if let reminder {
                ShareLink(item: reminder) {
                    Label("Remind", systemImage: "bell")
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                        .fixedSize()
                        .padding(.horizontal, 14)
                        .frame(minHeight: 36)
                        .background(Palette.onHero.opacity(0.12), in: Capsule())
                        .foregroundStyle(Palette.onHero)
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .frame(minHeight: HitTarget.minimum)
                .accessibilityLabel("Send a balance reminder")
            }
        }
    }
}
