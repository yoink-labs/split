import SwiftUI
import UniformTypeIdentifiers

/// The account tab: profile, preferences, data export, sync and sign out.
struct AccountView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var store: ExpenseStore
    @Environment(\.horizontalSizeClass) private var size
    @AppStorage("split.appearance") private var appearance = "system"
    @AppStorage("split.balanceReminders") private var balanceReminders = true
    @AppStorage(CrashReporting.enabledKey) private var crashReports = true
    @EnvironmentObject private var fx: FXStore
    @State private var importing = false
    @State private var converting = false
    @State private var confirmSignOut = false
    @State private var exporting = false
    @State private var exportText = ""
    @State private var exportError: String?
    @State private var showTipJar = false
    @State private var choosingAvatar = false

    private var activeGroups: [ExpenseGroup] {
        store.groups.filter { !($0.archived ?? false) }
    }

    private var peopleCount: Int {
        Set(activeGroups.flatMap { $0.members.map(Analytics.key) }).count
    }

    private var entryCount: Int {
        activeGroups.reduce(0) { $0 + store.entries(in: $1).count }
    }

    private var version: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        return "Split \(version) (\(build))"
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    profileLink
                    if size == .regular {
                        HStack(alignment: .top, spacing: 18) {
                            VStack(alignment: .leading, spacing: 18) {
                                preferences
                                syncSection
                            }
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                            VStack(alignment: .leading, spacing: 18) {
                                dataSection
                                privacySection
                                exploreSection
                                signOutSection
                            }
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                        }
                    } else {
                        preferences
                        dataSection
                        privacySection
                        exploreSection
                        syncSection
                        signOutSection
                    }
                    Text(version)
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .frame(maxWidth: .infinity)
                        .padding(.top, 2)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
                .frame(maxWidth: 900)
                .frame(maxWidth: .infinity)
            }
            .background(AppBackground())
            .ledgerDestinations()
            .sheet(isPresented: $importing) { SplitwiseImportView() }
            .sheet(isPresented: $showTipJar) { TipJarView(store: .shared) }
            .navigationTitle("You")
            .confirmationDialog(
                session.isDemo ? "Leave the sample preview?" : "Sign out?",
                isPresented: $confirmSignOut,
                titleVisibility: .visible
            ) {
                Button(session.isDemo ? "Leave preview" : "Sign out", role: .destructive) {
                    Task { await session.signOut() }
                }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(store.pending > 0
                     ? "\(store.pending) unsynced \(store.pending == 1 ? "change" : "changes") will stay on this device for this account. Sign back in to upload them."
                     : "Your shared expenses will be here when you return.")
            }
            .fileExporter(
                isPresented: $exporting,
                document: LedgerExportFile(exportText),
                contentType: .commaSeparatedText,
                defaultFilename: "Split data"
            ) { result in
                if case .failure(let error) = result { exportError = error.localizedDescription }
            }
        }
    }

    private var profileLink: some View {
        NavigationLink(value: LedgerRoute.account(session.userID ?? "")) { profile }
            .buttonStyle(.plain)
            .accessibilityHint("Opens your charges by group")
            .sheet(isPresented: $choosingAvatar) { AvatarPickerView() }
    }

    private var profile: some View {
        let identity = HStack(spacing: 14) {
                Button { choosingAvatar = true } label: {
                    Avatar(name: session.displayName, size: 56, tint: Palette.lime, avatarURL: store.myAvatarURL)
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: "pencil")
                                .font(.system(size: 10, weight: .bold))
                                .frame(width: 20, height: 20)
                                .background(Circle().fill(Palette.lime))
                                .foregroundStyle(Palette.hero)
                                .overlay(Circle().stroke(Palette.hero, lineWidth: 2))
                        }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Change avatar")
                VStack(alignment: .leading, spacing: 3) {
                    Text(session.displayName)
                        .font(.splitDisplay(24))
                        .foregroundStyle(Palette.onHero)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    Text(session.isDemo ? "Sample preview" : "Free, every feature, no ads")
                        .font(.caption)
                        .foregroundStyle(Palette.lime.opacity(0.62))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        let stats = HStack(spacing: 0) {
            stat("\(activeGroups.count)", label: "Groups")
            statDivider
            stat("\(peopleCount)", label: "People")
            statDivider
            stat("\(entryCount)", label: "Entries")
        }
        .padding(.vertical, 10)
        .background(Palette.onHero.opacity(0.06), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(activeGroups.count) groups, \(peopleCount) people, \(entryCount) entries")
        let chevron = Image(systemName: "chevron.right")
            .font(.caption.weight(.bold))
            .foregroundStyle(Palette.lime.opacity(0.5))
        return Group {
            if size == .regular {
                HStack(spacing: Spacing.l) {
                    identity.frame(maxWidth: .infinity, alignment: .leading)
                    stats.frame(maxWidth: 360)
                    chevron
                }
            } else {
                VStack(alignment: .leading, spacing: 16) {
                    HStack { identity; Spacer(minLength: 0); chevron }
                    stats
                }
            }
        }
        .padding(18)
        .background(
            LinearGradient(colors: [Palette.hero, Palette.hero.opacity(0.92)], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous)
        )
        .overlay(RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous).strokeBorder(Palette.lime.opacity(0.14)))
        .accessibilityElement(children: .combine)
    }

    private func stat(_ value: String, label: String) -> some View {
        VStack(spacing: 3) {
            Text(value)
                .font(.splitDisplay(22))
                .foregroundStyle(Palette.lime)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .contentTransition(.numericText())
            Text(label)
                .font(.caption)
                .foregroundStyle(Palette.onHero.opacity(0.6))
        }
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }

    private var statDivider: some View {
        Rectangle()
            .fill(Palette.lime.opacity(0.16))
            .frame(width: 1, height: 32)
            .accessibilityHidden(true)
    }

    private var appearanceSummary: String {
        let palettes = AppAppearance.shared
        let mode = appearance == "light" ? "Light" : appearance == "dark" ? "Dark" : "System"
        let palette = palettes.light == palettes.dark ? palettes.light.label : "\(palettes.light.label) / \(palettes.dark.label)"
        return "\(mode) · \(palette)"
    }

    private var preferences: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Preferences")
            Card(padding: 0) {
                VStack(spacing: 0) {
                    Button { choosingAvatar = true } label: {
                        settingsRow(icon: "person.crop.circle", title: "Avatar", subtitle: nil) {
                            HStack(spacing: 8) {
                                Avatar(name: session.displayName, size: 28, avatarURL: store.myAvatarURL)
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    NavigationLink {
                        AppearanceView()
                    } label: {
                        settingsRow(icon: "paintpalette", title: "Appearance", subtitle: nil) {
                            HStack(spacing: 6) {
                                Text(appearanceSummary).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    settingsRow(
                        icon: "bell.badge",
                        title: "Balance reminders",
                        subtitle: nil
                    ) {
                        Toggle("Remind me about balances", isOn: $balanceReminders)
                            .labelsHidden()
                    }
                    if balanceReminders, !Analytics.personBalances(groups: store.groups, entries: store.entries, userID: store.currentUserID).isEmpty {
                        reminderNote
                    }
                    rowDivider
                    settingsRow(
                        icon: "person.crop.circle.badge.questionmark",
                        title: "Let people find me",
                        subtitle: "Friend requests by sign-in email"
                    ) {
                        Toggle("Let people find me", isOn: Binding(
                            get: { store.discoverable },
                            set: { value in Task { try? await store.setDiscoverable(value) } }
                        ))
                        .labelsHidden()
                    }
                    rowDivider
                    NavigationLink {
                        PaymentSettings(initial: store.state.snapshot.paymentMethods,
                                        shareWithFriends: store.state.snapshot.sharePaymentWithFriends ?? false)
                    } label: {
                        settingsRow(icon: "creditcard", title: "Payment methods", subtitle: nil) {
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    settingsRow(
                        icon: "banknote",
                        title: "Home currency",
                        subtitle: nil
                    ) {
                        Picker("Home currency", selection: $fx.home) {
                            ForEach(Money.currencies, id: \.self) { code in
                                Text(code).tag(code)
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .accessibilityIdentifier("home-currency")
                    }
                    rowDivider
                    Button { converting = true } label: {
                        settingsRow(
                            icon: "dollarsign.arrow.circlepath",
                            title: "Free currency conversion",
                            subtitle: nil
                        ) {
                            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the currency converter")
                }
            }
        }
        .sheet(isPresented: $converting) { ConverterView() }
    }

    @ViewBuilder
    private var reminderNote: some View {
        let count = Analytics.personBalances(groups: store.groups, entries: store.entries, userID: store.currentUserID).count
        HStack(spacing: 8) {
            Image(systemName: "bell.badge.fill")
                .font(.caption)
                .foregroundStyle(Palette.evergreen)
                .accessibilityHidden(true)
            Text("\(count) \(count == 1 ? "person has" : "people have") an open balance.")
                .font(.caption)
                .foregroundStyle(Palette.evergreen)
            Spacer(minLength: 0)
        }
        .padding(.leading, 60)
        .padding(.trailing, 14)
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
    }

    private func settingsRow<Content: View>(
        icon: String,
        title: String,
        subtitle: String?,
        @ViewBuilder trailing: () -> Content
    ) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 34, height: 34)
                .background(Palette.raised)
                .foregroundStyle(Palette.evergreen)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            trailing()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
    }

    private var rowDivider: some View {
        Divider().overlay(Palette.line).padding(.leading, 60)
    }

    private var dataSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Your data")
            Card(padding: 0) {
                VStack(spacing: 0) {
                    Button {
                        prepareExport()
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "square.and.arrow.up")
                                .font(.system(size: 15, weight: .semibold))
                                .frame(width: 34, height: 34)
                                .background(Palette.raised)
                                .foregroundStyle(Palette.evergreen)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Export all data")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Palette.ink)
                                Text("\(store.groups.count) \(store.groups.count == 1 ? "group" : "groups") as CSV, one section each")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Creates a CSV file with every group and entry")
                    rowDivider
                    Button { importing = true } label: {
                        settingsRow(icon: "arrow.down.doc", title: "Import from Splitwise", subtitle: nil) {
                            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(.tertiary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("account-import-splitwise")
                    if let exportError {
                        Divider().overlay(Palette.line)
                        InlineError(text: exportError)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                    }
                }
            }
        }
    }

    private var privacySection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Privacy")
            Card(padding: 0) {
                settingsRow(
                    icon: "ladybug",
                    title: "Send crash reports",
                    subtitle: "Technical details only, sent to Sentry. No receipts, names or personal info."
                ) {
                    Toggle("Send crash reports", isOn: $crashReports)
                        .labelsHidden()
                        .accessibilityIdentifier("account-crash-reports")
                }
            }
            Text("Changes take effect the next time you open Split.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
        }
    }

    private var exploreSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Explore")
            Card(padding: 0) {
                VStack(spacing: 0) {
                    NavigationLink { SearchView(showsClose: false) } label: {
                        navigationLabel(icon: "magnifyingglass", title: "Search", subtitle: nil)
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    NavigationLink { AnalyticsView(groupID: nil) } label: {
                        navigationLabel(icon: "chart.bar.xaxis", title: "Analytics", subtitle: nil)
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    NavigationLink { FriendSettingsView() } label: {
                        navigationLabel(icon: "person.crop.circle.badge.plus", title: "Friends", subtitle: nil)
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    NavigationLink { InvitationsView(showsClose: false) } label: {
                        navigationLabel(icon: "tray.and.arrow.down", title: "Invitations",
                                        subtitle: store.invitationCount > 0 ? "\(store.invitationCount) waiting for you" : "Groups you’re invited to")
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    NavigationLink { DeviceAccessView() } label: {
                        navigationLabel(icon: "terminal", title: "AI & CLI", subtitle: nil)
                    }
                    .buttonStyle(.plain)
                    rowDivider
                    Button { showTipJar = true } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "heart.fill")
                                .font(.system(size: 15, weight: .semibold))
                                .frame(width: 34, height: 34)
                                .background(Color.pink.opacity(0.14))
                                .foregroundStyle(.pink)
                                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Tip the devs")
                                    .font(.subheadline.weight(.semibold))
                                    .foregroundStyle(Palette.ink)
                                Text("Optional. Unlocks nothing")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.right")
                                .font(.caption2.weight(.bold))
                                .foregroundStyle(.tertiary)
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 12)
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityHint("Opens the optional tip jar")
                    .accessibilityIdentifier("account-tip-the-devs")
                    rowDivider
                    NavigationLink { ThirdPartyNoticesView() } label: {
                        navigationLabel(icon: "doc.text", title: "Third-party notices", subtitle: nil)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func navigationLabel(icon: String, title: String, subtitle: String?) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 34, height: 34)
                .background(Palette.raised)
                .foregroundStyle(Palette.evergreen)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                if let subtitle {
                    Text(subtitle)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 8)
            Image(systemName: "chevron.right")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.tertiary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
    }

    private var syncSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionHeader(title: "Sync")
            Card {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 9) {
                        Label(syncTitle, systemImage: syncSymbol)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(syncTint)
                        Spacer(minLength: 8)
                        if store.syncing {
                            ProgressView()
                                .controlSize(.small)
                                .accessibilityLabel("Syncing")
                        }
                    }
                    Text(syncDetail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                    if let error = store.error {
                        InlineError(text: error)
                    }
                    if !session.isDemo {
                        Button {
                            Task { await store.sync() }
                        } label: {
                            Label(store.syncing ? "Syncing…" : "Sync now", systemImage: "arrow.triangle.2.circlepath")
                        }
                        .buttonStyle(GhostButton())
                        .disabled(store.syncing || !store.online)
                    }
                }
            }
        }
    }

    private var syncTitle: String {
        if session.isDemo { return "Sample data" }
        if !store.online { return "Offline" }
        if store.syncing { return "Syncing" }
        if store.error != nil { return "Sync needs attention" }
        if store.pending > 0 { return "\(store.pending) waiting to sync" }
        return "Up to date"
    }

    private var syncDetail: String {
        if session.isDemo { return "Changes stay on this device. Sign in to sync real groups and expenses." }
        if !store.online { return "New changes are saved here and upload when you reconnect." }
        if store.syncing { return "Uploading pending changes, then refreshing your ledger." }
        if store.error != nil { return "Your changes are safe on this device. Try again when you are ready." }
        if store.pending > 0 { return "Saved on this device. Split uploads them in order." }
        return "Everything is on the server."
    }

    private var syncSymbol: String {
        if session.isDemo { return "sparkles" }
        if !store.online { return "wifi.slash" }
        if store.syncing { return "arrow.triangle.2.circlepath" }
        if store.error != nil { return "exclamationmark.circle" }
        if store.pending > 0 { return "arrow.triangle.2.circlepath" }
        return "checkmark.circle"
    }

    private var syncTint: Color {
        if session.isDemo { return .secondary }
        if !store.online { return Palette.amber }
        if store.error != nil { return Palette.negative }
        if store.syncing || store.pending > 0 { return Palette.amber }
        return Palette.evergreen
    }

    private var signOutSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let error = session.error {
                InlineError(text: error)
            }
            Card(padding: 0) {
                Button(role: .destructive) {
                    confirmSignOut = true
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "rectangle.portrait.and.arrow.right")
                            .font(.system(size: 15, weight: .semibold))
                            .frame(width: 34, height: 34)
                            .background(Palette.negative.opacity(0.12))
                            .foregroundStyle(Palette.negative)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .accessibilityHidden(true)
                        Text(session.isDemo ? "Leave preview and sign in" : "Sign out")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.negative)
                        Spacer(minLength: 8)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(minHeight: 56)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func prepareExport() {
        exportError = nil
        var parts: [String] = ["# Split data", "# Exported \(ISO8601DateFormatter().string(from: Date()))"]
        if store.groups.isEmpty {
            let placeholder = ExpenseGroup(name: "Split", kind: "group", currency: fx.home, members: [])
            parts.append(LedgerCSV.export([], group: placeholder))
        } else {
            for group in store.groups.sorted(by: { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) {
                let name = group.name
                    .replacingOccurrences(of: "\r", with: " ")
                    .replacingOccurrences(of: "\n", with: " ")
                parts.append("# Group: \(name)")
                parts.append(LedgerCSV.export(store.entries(in: group), group: group))
            }
        }
        exportText = parts.joined(separator: "\r\n") + "\r\n"
        exporting = true
    }
}

private struct ThirdPartyNoticesView: View {
    private let notices: [(title: String, resource: String)] = [
        ("ManaWG", "manawg"),
        ("ShareTab", "sharetab"),
        ("Spliit", "spliit"),
        ("Split Pro", "split-pro"),
        ("Sentry Cocoa SDK", "sentry-cocoa")
    ]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                SectionHeader(title: "Open-source work Split builds on")
                Card(padding: 0) {
                    VStack(spacing: 0) {
                        ForEach(Array(notices.enumerated()), id: \.offset) { index, notice in
                            NavigationLink {
                                LicenseTextView(title: notice.title, text: Self.license(notice.resource))
                            } label: {
                                HStack(spacing: 12) {
                                    Text(notice.title)
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Palette.ink)
                                    Spacer(minLength: 8)
                                    Image(systemName: "chevron.right")
                                        .font(.caption2.weight(.bold))
                                        .foregroundStyle(.tertiary)
                                }
                                .padding(.horizontal, 14)
                                .padding(.vertical, 12)
                                .frame(minHeight: 52)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if index < notices.count - 1 {
                                Divider().overlay(Palette.line).padding(.leading, 14)
                            }
                        }
                    }
                }
                if let url = URL(string: "https://yoinklabs.dev") {
                    Link("Visit Yoink Labs", destination: url)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Palette.evergreen)
                        .frame(minHeight: 44)
                }
            }
            .padding(16)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .background(AppBackground())
        .navigationTitle("Third-party notices")
        .navigationBarTitleDisplayMode(.inline)
    }

    private static func license(_ project: String) -> String {
        guard let url = Bundle.main.url(forResource: project, withExtension: "txt", subdirectory: "licenses"),
              let text = try? String(contentsOf: url, encoding: .utf8) else {
            return "License unavailable."
        }
        return text
    }
}

private struct LicenseTextView: View {
    var title: String
    var text: String

    var body: some View {
        ScrollView {
            Text(verbatim: text)
                .font(.footnote)
                .textSelection(.enabled)
                .padding(18)
                .frame(maxWidth: 760)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(AppBackground())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
