import SwiftUI

// Shared layout tokens and building blocks. Every screen uses these so
// spacing, corners, rows and actions line up across the app.
// Reference: Apple Human Interface Guidelines (layout, toolbars, buttons,
// empty states) and docs/design/ui-audit.md.

/// A 4-point spacing scale.
enum Spacing {
    static let xxs: CGFloat = 4
    static let xs: CGFloat = 8
    static let s: CGFloat = 12
    static let m: CGFloat = 16
    static let l: CGFloat = 20
    static let xl: CGFloat = 24
    static let xxl: CGFloat = 32
    /// Horizontal page margin for scrolling screens.
    static let page: CGFloat = 16
    /// Vertical gap between the sections of a screen.
    static let section: CGFloat = 20
}

/// Corner radii, from small controls up to header cards.
enum Radius {
    static let badge: CGFloat = 12
    static let card: CGFloat = 14
    static let header: CGFloat = 16
}

/// Minimum tap target from the HIG.
enum HitTarget {
    static let minimum: CGFloat = 44
    static let button: CGFloat = 48
}

// MARK: - Buttons

/// The one prominent action on a screen (Add expense, New group).
struct PrimaryButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, Spacing.m)
            .frame(maxWidth: .infinity, minHeight: HitTarget.button)
            .foregroundStyle(Palette.hero)
            .contentShape(Capsule())
            .glassCapsule(tint: Palette.lime)
            .opacity(configuration.isPressed ? 0.8 : 1)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .animation(.snappy(duration: 0.16), value: configuration.isPressed)
    }
}

/// A companion to the primary action (Settle up).
struct SecondaryButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .padding(.horizontal, Spacing.m)
            .frame(maxWidth: .infinity, minHeight: HitTarget.button)
            .foregroundStyle(Palette.ink)
            .contentShape(Capsule())
            .glassCapsule(tint: Palette.card.opacity(0.5))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.45)
            .animation(.snappy(duration: 0.16), value: configuration.isPressed)
    }
}

extension ButtonStyle where Self == PrimaryButtonStyle {
    static var splitPrimary: PrimaryButtonStyle { PrimaryButtonStyle() }
}
extension ButtonStyle where Self == SecondaryButtonStyle {
    static var splitSecondary: SecondaryButtonStyle { SecondaryButtonStyle() }
}

/// A row of equal-width actions that fills the content width, and stacks
/// vertically at accessibility text sizes so nothing truncates.
struct ActionBar<Content: View>: View {
    @ViewBuilder var content: Content
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(spacing: Spacing.xs) { content }
        } else {
            HStack(spacing: Spacing.xs) { content }
        }
    }
}

// MARK: - Amounts

/// A balance from one person's point of view: green when they get money back,
/// coral when they owe. The caption names the direction so colour is never
/// the only signal.
struct BalanceLabel: View {
    @EnvironmentObject private var fx: FXStore
    var amounts: [String: Int64]
    /// Caption when the amount is positive (money comes back) and negative.
    var positive = "gets back"
    var negative = "owes"
    var alignment: HorizontalAlignment = .trailing
    var font: Font = .splitAmount(16)

    var body: some View {
        let result = fx.total(amounts, in: fx.home)
        let amount = result.amount
        let unsettled = amounts.values.contains { $0 != 0 }
        VStack(alignment: alignment, spacing: 1) {
            Text(unsettled ? fx.homeDisplayText(amounts, magnitude: true) : "Settled up")
                .font(font)
                .foregroundStyle(!result.missing.isEmpty || amount == 0 ? Palette.ink : amount > 0 ? Palette.positive : Palette.negative)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .contentTransition(.numericText())
            if result.missing.isEmpty && amount != 0 {
                Text(amount > 0 ? positive : negative)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// A balance as one readable phrase for list rows: "You’re owed ≈ USD 2,300.17",
/// with the amount in the balance colour, or the settled text.
struct BalancePhrase: View {
    @EnvironmentObject private var fx: FXStore
    var amounts: [String: Int64]
    var positive = "You’re owed"
    var negative = "You owe"
    var settled = "Settled up"

    var body: some View {
        let result = fx.total(amounts, in: fx.home)
        Group {
            if amounts.values.allSatisfy({ $0 == 0 }) {
                Text(settled).foregroundStyle(.secondary)
            } else if !result.missing.isEmpty {
                Text(fx.homeDisplayText(amounts, magnitude: true)).foregroundStyle(.secondary)
            } else {
                Text(result.amount > 0 ? positive + " " : negative + " ").foregroundStyle(.secondary)
                    + Text(fx.homeDisplayText(amounts, magnitude: true))
                    .font(.splitAmount(15, weight: .semibold))
                    .foregroundStyle(result.amount > 0 ? Palette.positive : Palette.negative)
            }
        }
        .font(.subheadline)
        .lineLimit(1)
        .minimumScaleFactor(0.85)
        .contentTransition(.numericText())
    }
}

// MARK: - Rows

/// The standard ledger row: a leading badge, a title and detail line, and a
/// trailing value with a caption. Used for charges, payments and statements.
struct LedgerRow<Leading: View>: View {
    var title: String
    var detail: String
    var value: String
    var valueCaption: String?
    var valueTint: Color = Palette.ink
    var detailLineLimit = 1
    @ViewBuilder var leading: Leading

    var body: some View {
        HStack(alignment: .center, spacing: Spacing.s) {
            leading
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    Text(title)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(value)
                        .font(.splitAmount(16))
                        .foregroundStyle(valueTint)
                        .lineLimit(1)
                        .fixedSize()
                }
                HStack(alignment: .firstTextBaseline, spacing: Spacing.xs) {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(detailLineLimit)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if let valueCaption {
                        Text(valueCaption)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
            }
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.tertiary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, Spacing.m)
        .padding(.vertical, Spacing.s)
        .frame(minHeight: HitTarget.minimum)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// A divider inset to line up with row text after a leading badge.
struct RowDivider: View {
    var inset: CGFloat = Spacing.m + 40 + Spacing.s
    var body: some View {
        Divider().overlay(Palette.line).padding(.leading, inset)
    }
}

// MARK: - Empty states

/// The system empty state with at most one primary action, centred in the
/// available space.
struct EmptyStateView: View {
    var title: String
    var message: String
    var symbol: String
    var actionTitle: String? = nil
    var actionSymbol: String = "plus"
    var action: (() -> Void)? = nil

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: symbol)
        } description: {
            Text(message)
        } actions: {
            if let actionTitle, let action {
                Button(action: action) { Label(actionTitle, systemImage: actionSymbol) }
                    .buttonStyle(.splitPrimary)
                    .frame(maxWidth: 260)
            }
        }
        .foregroundStyle(Palette.ink)
    }
}

// MARK: - Dates

enum LedgerDate {
    private static let parser: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()
    private static let plain = ISO8601DateFormatter()

    static func date(_ stamp: String) -> Date? {
        parser.date(from: stamp) ?? plain.date(from: stamp)
    }

    /// "Nov 17", or "Nov 17, 2025" outside the current year.
    static func short(_ stamp: String) -> String {
        guard let date = date(stamp) else { return String(stamp.prefix(10)) }
        let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
        return sameYear ? date.formatted(.dateTime.month(.abbreviated).day()) : date.formatted(.dateTime.month(.abbreviated).day().year())
    }
}

// MARK: - Headers

/// The ink header card at the top of a group, person or statement: a badge or
/// avatar, a title and subtitle, then any balances or controls below.
struct HeroHeader<Leading: View, Footer: View, Side: View>: View {
    var title: String
    var subtitle: String
    @ViewBuilder var leading: Leading
    @ViewBuilder var footer: Footer
    /// Figures that sit beside the balance on a wide card and under it on a
    /// narrow one, so a wide card is never half empty.
    @ViewBuilder var side: Side
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize

    private var wide: Bool { width >= 620 && !typeSize.isAccessibilitySize }

    var body: some View {
        let identity = HStack(alignment: .center, spacing: Spacing.s) {
            leading
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.splitDisplay(22))
                    .foregroundStyle(Palette.onHero)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .accessibilityAddTraits(.isHeader)
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(Palette.onHero.opacity(0.6))
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        Group {
            if wide {
                HStack(alignment: .center, spacing: Spacing.xl) {
                    VStack(alignment: .leading, spacing: Spacing.m) { identity; footer }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    side.frame(width: 300, alignment: .leading)
                }
            } else {
                VStack(alignment: .leading, spacing: Spacing.m) { identity; footer; side }
            }
        }
        .padding(wide ? 24 : Spacing.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(colors: [Palette.hero, Palette.hero.opacity(0.92)], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous)
        )
        .overlay(RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous).strokeBorder(Palette.lime.opacity(0.14)))
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}

extension HeroHeader where Side == EmptyView {
    init(title: String, subtitle: String, @ViewBuilder leading: () -> Leading, @ViewBuilder footer: () -> Footer) {
        self.init(title: title, subtitle: subtitle, leading: leading, footer: footer, side: { EmptyView() })
    }
}

/// Net balances inside a `HeroHeader`, one line per currency.
struct HeroBalances: View {
    @EnvironmentObject private var fx: FXStore
    var balances: [(currency: String, amount: Int64)]
    var positive = "gets back"
    var negative = "owes"

    var body: some View {
        let amounts = Dictionary(uniqueKeysWithValues: balances.map { ($0.currency, $0.amount) })
        let result = fx.total(amounts, in: fx.home)
        if amounts.values.allSatisfy({ $0 == 0 }) {
            Label("Settled up", systemImage: "checkmark.circle.fill")
                .font(.headline)
                .foregroundStyle(Palette.lime)
        } else {
            VStack(alignment: .leading, spacing: 0) {
                if result.missing.isEmpty && result.amount != 0 {
                    Text(result.amount > 0 ? positive.prefix(1).capitalized + positive.dropFirst() : negative.prefix(1).capitalized + negative.dropFirst())
                        .font(.headline)
                        .foregroundStyle(Palette.onHero.opacity(0.85))
                }
                if result.missing.isEmpty {
                    MoneyText(minor: abs(result.amount), currency: fx.home, size: 40,
                              approximate: amounts.contains { $0.key != fx.home && $0.value != 0 })
                        .foregroundStyle(result.amount < 0 ? Palette.heroNegative : Palette.lime)
                        .contentTransition(.numericText())
                } else {
                    Text(fx.homeDisplayText(amounts, magnitude: true))
                        .font(.splitAmount(24, weight: .bold))
                        .foregroundStyle(Palette.onHero)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// Two or three small figures under a hero balance (Paid, Share, Entries).
struct HeroStats: View {
    var items: [(label: String, value: String)]
    var vertical = false
    @Environment(\.dynamicTypeSize) private var typeSize
    var body: some View {
        Group {
            if vertical {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                        if index > 0 { Rectangle().fill(Palette.onHero.opacity(0.1)).frame(height: 1) }
                        HStack {
                            Text(item.label).font(.subheadline).foregroundStyle(Palette.onHero.opacity(0.65))
                            Spacer(minLength: Spacing.xs)
                            Text(item.value).font(.splitAmount(17)).foregroundStyle(Palette.onHero).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        .padding(.vertical, 10)
                    }
                }
                .padding(.horizontal, 14)
                .background(Palette.onHero.opacity(0.06), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            } else if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: Spacing.xs) { cells }
            } else {
                HStack(alignment: .top, spacing: Spacing.s) { cells }
            }
        }
        .padding(.top, Spacing.xxs)
        .accessibilityElement(children: .combine)
    }
    @ViewBuilder private var cells: some View {
        ForEach(items, id: \.label) { item in
            VStack(alignment: .leading, spacing: 1) {
                Text(item.label)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Palette.lime.opacity(0.6))
                Text(item.value)
                    .font(.splitAmount(15))
                    .foregroundStyle(Palette.onHero.opacity(0.92))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

extension View {
    /// Fades the trailing edge of a horizontal scroller so a clipped item
    /// reads as "more this way" instead of a cut-off pill, without letting
    /// content slide under a side toolbar or the fold.
    func trailingScrollFade() -> some View {
        mask(
            LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.9),
                                   .init(color: .black.opacity(0), location: 1)],
                           startPoint: .leading, endPoint: .trailing)
        )
    }
}

/// An amount set like a price tag: a small raised currency mark, a large
/// whole number and small raised cents, so big balances read at a glance.
struct MoneyText: View {
    let minor: Int64
    let currency: String
    var size: CGFloat = 34
    var weight: Font.Weight = .bold
    var approximate: Bool = false

    var body: some View {
        let parts = MoneyText.parts(abs(minor), currency)
        let small = Font.splitAmount(size * 0.5, weight: weight)
        let raise = size * 0.36
        Text("\(Text(approximate ? "≈ " : "").font(small).foregroundStyle(.secondary))\(Text(minor < 0 ? "−" : "").font(.splitAmount(size, weight: weight)))\(Text(parts.symbol).font(small).baselineOffset(raise))\(Text(parts.whole).font(.splitAmount(size, weight: weight)))\(Text(parts.fraction).font(small).baselineOffset(raise))")
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .accessibilityLabel((approximate ? "about " : "") + Money.display(minor, currency))
    }

    static func parts(_ minor: Int64, _ currency: String) -> (symbol: String, whole: String, fraction: String) {
        let symbolFormatter = NumberFormatter()
        symbolFormatter.numberStyle = .currency
        symbolFormatter.locale = Locale(identifier: "en_US")
        symbolFormatter.currencyCode = currency
        var symbol = symbolFormatter.currencySymbol ?? currency
        if symbol == currency { symbol += " " }
        let grouping = NumberFormatter()
        grouping.numberStyle = .decimal
        grouping.maximumFractionDigits = 0
        let whole = grouping.string(from: NSNumber(value: minor / 100)) ?? "\(minor / 100)"
        let decimal = Locale.current.decimalSeparator ?? "."
        return (symbol, whole, decimal + String(format: "%02lld", minor % 100))
    }
}

/// Overlapping initials for a handful of people, with a count for the rest.
struct AvatarStack: View {
    let names: [String]
    var size: CGFloat = 28
    var limit: Int = 4
    var ring: Color = Palette.hero
    var tint: Color? = nil
    /// Text colour for the "+N" overflow, readable on `ring`.
    var onRing: Color = Palette.onHero

    var body: some View {
        HStack(spacing: -size * 0.22) {
            ForEach(Array(names.prefix(limit).enumerated()), id: \.offset) { _, name in
                Avatar(name: name, size: size, tint: tint)
                    .background(Circle().fill(ring))
                    .overlay(Circle().stroke(ring, lineWidth: 2))
            }
            if names.count > limit {
                Text("+\(names.count - limit)")
                    .font(.system(size: size * 0.36, weight: .bold, design: .rounded))
                    .frame(width: size, height: size)
                    .background(Circle().fill(onRing.opacity(0.14)))
                    .background(Circle().fill(ring))
                    .overlay(Circle().stroke(ring, lineWidth: 2))
                    .foregroundStyle(onRing.opacity(0.85))
            }
        }
        .accessibilityHidden(true)
    }
}
