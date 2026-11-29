import SwiftUI

struct RootView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var store: ExpenseStore
    @EnvironmentObject private var fx: FXStore
    @State private var showInvite = false
    private var rateCurrencies: Set<String> {
        Set((store.entries + store.pendingSettlements).flatMap { [$0.currency, $0.exchange?.target ?? $0.currency] })
            .union(store.groups.map(\.currency))
    }

    private var historyKey: [String] {
        let pairs = (store.entries + store.pendingSettlements).compactMap { entry -> String? in
            guard entry.exchange?.target != fx.home else { return nil }
            let basis = entry.exchange?.statementAmount == nil ? entry : entry.settling
            guard basis.currency != fx.home else { return nil }
            return "\(basis.currency)|\(basis.exchange?.date ?? basis.day)"
        }
        return [fx.home] + Set(pairs).sorted()
    }

    var body: some View {
        Group {
            if session.loading {
                ZStack {
                    Color("SplitLaunchGreen").ignoresSafeArea()
                    Image("SplitLaunchMark")
                        .accessibilityLabel("Split")
                    ProgressView()
                        .tint(Color(hex: 0x12382B))
                        .accessibilityLabel("Opening Split")
                        .offset(y: 100)
                }
            } else if session.userID == nil {
                WelcomeView()
            } else {
                MainView()
            }
        }
        .task(id: [fx.home] + rateCurrencies.sorted()) {
            await fx.refresh(currencies: rateCurrencies, into: fx.home)
        }
        .task(id: historyKey) {
            await fx.displayHistory(store.entries + store.pendingSettlements, into: fx.home)
        }
        .onChange(of: store.pendingInvite) { _, token in showInvite = token != nil && session.userID != nil && !session.isDemo }
        .onChange(of: session.userID) { _, id in showInvite = store.pendingInvite != nil && id != nil && !session.isDemo }
        .alert("Join your group", isPresented: $showInvite) {
            Button("Join") { Task { await store.join() } }
            Button("Not now", role: .cancel) { store.pendingInvite = nil }
        } message: {
            Text("Only accept links from people you know.")
        }
    }
}

struct WelcomeView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var store: ExpenseStore
    @Environment(\.horizontalSizeClass) private var size
    @State private var emailSheet = false
    @State private var showTipJar = false
    @State private var verticalToolbar = false

    var body: some View {
        NavigationStack { content }
    }

    private var content: some View {
        ScrollView {
            Group {
                if size == .regular {
                    VStack(alignment: .leading, spacing: 24) {
                        brand
                        HStack(alignment: .top, spacing: 28) {
                            hero
                            VStack(alignment: .leading, spacing: 18) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Get started").font(.title3.weight(.semibold)).foregroundStyle(Palette.ink)
                                    Text("Sign in, or try it with sample data.")
                                        .font(.caption).foregroundStyle(.secondary)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                signIn
                                Spacer(minLength: 0)
                                freeNote
                            }
                            .padding(20)
                            .frame(maxWidth: 380, maxHeight: .infinity, alignment: .topLeading)
                            .glassSurface(cornerRadius: 24, tint: Palette.card.opacity(0.5))
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        features
                        footer
                    }
                    .frame(maxWidth: 920)
                } else {
                    VStack(alignment: .leading, spacing: 26) {
                        brand
                        hero
                        signIn
                        freeNote
                        features
                        footer
                    }
                    .frame(maxWidth: 560)
                }
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 28)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .background(AppBackground())
        .readsVerticalToolbar($verticalToolbar)
        .toolbar(verticalToolbar ? .visible : .hidden, for: .navigationBar)
        .toolbar {
            if verticalToolbar {
                TipTheDevsToolbarItem(vertical: true) { showTipJar = true }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Continue with email", systemImage: "envelope") {
                        session.error = nil; session.awaitingCode = false; emailSheet = true
                    }
                    Button("Look around", systemImage: "sparkles") { session.demo() }
                }
            }
        }
        .sheet(isPresented: $emailSheet) { EmailView() }
        .sheet(isPresented: $showTipJar) { TipJarView(store: .shared) }
    }

    private var brand: some View {
        HStack(spacing: 10) {
            Image("SplitLogo")
                .resizable()
                .frame(width: 44, height: 44)
                .clipShape(RoundedRectangle(cornerRadius: 13, style: .continuous))
                .accessibilityHidden(true)
            Text("Split").font(.splitDisplay(27)).foregroundStyle(Palette.ink)
            Spacer(minLength: 8)
            if !verticalToolbar { TipTheDevsButton { showTipJar = true } }
        }
    }

    private var hero: some View {
        VStack(alignment: .leading, spacing: 18) {
            VStack(alignment: .leading, spacing: 10) {
                Text("Shared expenses, without the invoice.")
                    .font(.splitDisplay(36))
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text("Who paid, who owes, who’s square. Free, with no ads.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            miniLedger
        }
    }

    private var miniLedger: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Buenos Aires Trip")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.lime)
                Spacer()
                Text("4 people · ARS")
                    .font(.caption)
                    .foregroundStyle(Palette.lime.opacity(0.60))
            }
            HStack(alignment: .firstTextBaseline) {
                MoneyText(minor: 5_200_000, currency: "ARS", size: 32)
                    .foregroundStyle(Palette.lime)
                Text("you’re owed")
                    .font(.caption)
                    .foregroundStyle(Palette.lime.opacity(0.65))
                Spacer()
            }
            HStack(spacing: 8) {
                ForEach(["Maya", "Sam", "Harris"], id: \.self) { name in
                    HStack(spacing: 6) {
                        Avatar(name: name, size: 24, tint: Palette.lime)
                        Text(name)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Palette.lime.opacity(0.85))
                            .lineLimit(1)
                            .fixedSize(horizontal: true, vertical: false)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .background(Palette.lime.opacity(0.12))
                    .clipShape(Capsule())
                }
                Spacer()
            }
        }
        .padding(18)
        .background(Palette.hero)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 22, style: .continuous).stroke(Palette.lime.opacity(0.18), lineWidth: 1))
    }

    private var signIn: some View {
        VStack(spacing: 12) {
            if let error = session.error { InlineError(text: error) }
            if store.pendingInvite != nil {
                Label("Your invitation is ready. Sign in to join.", systemImage: "link")
                    .font(.subheadline)
                    .foregroundStyle(Palette.evergreen)
            }
            Button { Task { await session.social(apple: true) } } label: {
                Label("Continue with Apple", systemImage: "apple.logo")
            }
            .buttonStyle(SolidButton(tint: Color(light: 0x000000, dark: 0xFFFFFF), foreground: Color(light: 0xFFFFFF, dark: 0x000000)))
            Button { Task { await session.social(apple: false) } } label: {
                HStack(spacing: 10) {
                    Text("G").font(.headline.weight(.bold))
                    Text("Continue with Google").font(.headline)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 12)
                .frame(minHeight: 50)
                .background(Palette.card, in: Capsule())
                .overlay(Capsule().strokeBorder(Palette.line, lineWidth: 1))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .foregroundStyle(Palette.ink)
            if !verticalToolbar {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { emailButton; demoButton }
                    VStack(spacing: 8) { emailButton; demoButton }
                }
            }
            if session.working { ProgressView() }
        }
        .disabled(session.working)
    }

    private var emailButton: some View {
        Button {
            session.error = nil; session.awaitingCode = false; emailSheet = true
        } label: {
            Label("Email", systemImage: "envelope")
                .lineLimit(1)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(GhostButton())
        .accessibilityLabel("Continue with email")
    }

    private var demoButton: some View {
        Button { session.demo() } label: {
            Label("Look around", systemImage: "sparkles")
                .lineLimit(1)
                .frame(maxWidth: .infinity)
        }
        .buttonStyle(GhostButton())
        .accessibilityLabel("Take a look around")
    }

    private var features: some View {
        Card {
            VStack(alignment: .leading, spacing: 16) {
                Text("What you get")
                    .font(.headline)
                    .foregroundStyle(Palette.ink)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 260), spacing: 18, alignment: .leading)], alignment: .leading, spacing: 16) {
                    feature("person.3", "Groups and one-to-one tabs", "Trips, homes, couples and roommates — all in one ledger.")
                    feature("receipt", "Receipts, notes and comments", "Split items, claims and the story behind each expense.")
                    feature("chart.bar.xaxis", "Insights and search", "The features other apps charge for are simply here.")
                    feature("dollarsign.arrow.circlepath", "Free currency conversion", "Rates for the day you paid.")
                    feature("arrow.down.doc", "Import from Splitwise", "Every group, to the cent.")
                }
            }
        }
    }

    private var freeNote: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "heart.fill")
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 34, height: 34)
                .background(Palette.lime.opacity(0.45))
                .foregroundStyle(Palette.ink)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text("Free. Every feature.")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                Text("No ads, no Pro tier, no card.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .background(Palette.mint.opacity(0.45), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private func feature(_ symbol: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 34, height: 34)
                .background(Palette.lime.opacity(0.40))
                .foregroundStyle(Palette.ink)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink)
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
        }
    }

    private var footer: some View {
        VStack(spacing: 10) {
            Text("One Yoink account. Here, Wanderer, and beyond.")
                .font(.caption)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Text("Split does not move money. It keeps the record straight.")
                .font(.caption2)
                .foregroundStyle(.tertiary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }
}

struct EmailView: View {
    @EnvironmentObject var session: SessionStore
    @Environment(\.dismiss) var dismiss
    @State private var email = ""
    @State private var password = ""
    @State private var code = ""
    @State private var create = false
    var body: some View {
        NavigationStack {
            Form {
                Group {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(session.awaitingCode ? "Check your inbox" : "Your Yoink account")
                            .font(.splitDisplay(26))
                            .foregroundStyle(Palette.ink)
                        Text(session.awaitingCode ? "Enter the six-digit code we emailed you." : "Sign in with a code. The same account works across Yoink Labs.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .accessibilityElement(children: .combine)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 8))
                if session.awaitingCode {
                    Section {
                        TextField("Six-digit code", text: $code)
                            .keyboardType(.numberPad)
                            .textContentType(.oneTimeCode)
                            .accessibilityIdentifier("email-code")
                    }
                    Section {
                        Button("Verify code") { Task { await session.verify(code) } }
                            .buttonStyle(SolidButton())
                            .disabled(code.count != 6)
                        Button("Send a new code") { Task { await session.resend() } }
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.evergreen)
                            .frame(maxWidth: .infinity, minHeight: HitTarget.minimum)
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                    .listRowSeparator(.hidden)
                } else {
                    Section {
                        Picker("Account", selection: $create) {
                            Text("Sign in").tag(false)
                            Text("Sign up").tag(true)
                        }.pickerStyle(.segmented)
                        TextField("Email address", text: $email)
                            .accessibilityIdentifier("signup-email")
                            .textContentType(.emailAddress)
                            .keyboardType(.emailAddress)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        if create {
                            SecureField("Password · 15+ characters", text: $password)
                                .accessibilityIdentifier("signup-password")
                                .textContentType(.newPassword)
                            Text("Only needed once. Next time, use a code.")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                    Section {
                        Button("Email me a code") { Task { await session.sendCode(email: email, password: password, create: create) } }
                            .buttonStyle(SolidButton())
                            .disabled(!email.contains("@") || (create && password.count < 15))
                    }
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                }
                if session.working { ProgressView() }
                if let error = session.error { Section { InlineError(text: error) } }
                }
                .listRowBackground(Palette.card)
            }
            .scrollContentBackground(.hidden)
            .background(AppBackground())
            .disabled(session.working)
            .navigationTitle("Email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .onChange(of: session.userID) { _, id in if id != nil { dismiss() } }
        }
    }
}
