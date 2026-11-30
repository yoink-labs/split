import SwiftUI
import CoreImage.CIFilterBuiltins
import CryptoKit

struct InviteView: View {
    var group: ExpenseGroup
    @EnvironmentObject private var store: ExpenseStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var fx: FXStore
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var adding = false
    @State private var managing: Person?
    @State private var claimEmails: [String: String] = [:]
    @State private var notice: String?
    @State private var sending = false
    @State private var links: [String: URL] = [:]
    @State private var copied: String?
    @State private var busy: String?
    @State private var errors: [String: String] = [:]
    @State private var memberLinks: [MemberLink] = []
    @State private var active: [ActiveInvite] = []
    @State private var inviteToRevoke: ActiveInvite?
    @State private var inviteError: String?
    @State private var revoking = false
    @State private var width: CGFloat = 0
    private var current: ExpenseGroup { store.group(group.id) ?? group }
    private var placeholders: [Person] { current.members.filter { $0.userID == nil && $0.removed != true } }
    private var joined: [Person] { current.members.filter { $0.userID != nil && $0.removed != true } }

    /// Each member's paid, share and balance across the group's currencies,
    /// in the home currency, so the roster reads like the web's.
    private var standing: [String: (paid: Int64, share: Int64, net: Int64, approximate: Bool)] {
        let entries = store.entries(in: current)
        let currencies = Set(entries.map(\.currency))
        var result: [String: (paid: Int64, share: Int64, net: Int64, approximate: Bool)] = [:]
        for currency in currencies {
            let converts = currency != fx.home
            for row in Analytics.personSpend(current, entries: entries, currency: currency, people: current.members) {
                func home(_ amount: Int64) -> Int64 { converts ? fx.total([currency: amount], in: fx.home).amount : amount }
                var value = result[row.person.id] ?? (0, 0, 0, false)
                value.paid += home(row.paid)
                value.share += home(row.share)
                value.net += home(row.net)
                if converts && (row.paid != 0 || row.share != 0 || row.net != 0) { value.approximate = true }
                result[row.person.id] = value
            }
        }
        return result
    }

    private func paidShare(_ value: (paid: Int64, share: Int64, net: Int64, approximate: Bool)) -> String {
        "Paid \(Money.display(value.paid, fx.home)) · Share \(Money.display(value.share, fx.home))"
    }

    /// Two columns: the roster beside the invite column.
    private var split: Bool { width >= 720 && canManage }
    private var inviteColumnWidth: CGFloat { min(360, width * 0.42) }
    /// The roster's own width, not the screen's, so the two-column layout
    /// still gets the compact row when its column is narrow.
    private var rosterWidth: CGFloat { split ? width - inviteColumnWidth - Spacing.l : width }
    private var narrowRoster: Bool { rosterWidth > 0 && rosterWidth < 560 }

    private func standingColumn(_ value: (paid: Int64, share: Int64, net: Int64, approximate: Bool)?) -> some View {
        VStack(alignment: .trailing, spacing: 2) {
            if let value, value.paid != 0 || value.share != 0 || value.net != 0 {
                let mark = value.approximate ? "≈ " : ""
                Text(value.net == 0 ? "Settled" : mark + Money.display(abs(value.net), fx.home))
                    .font(.splitAmount(14))
                    .foregroundStyle(value.net > 0 ? Palette.positive : value.net < 0 ? Palette.negative : Color.secondary)
                if !narrowRoster {
                    Text(paidShare(value)).font(.caption2).foregroundStyle(.secondary)
                }
            }
        }
        .lineLimit(1)
    }

    private var canManage: Bool {
        current.members.contains { $0.userID == session.userID && $0.userID != nil && $0.removed != true }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.l) {
            if split {
                HStack(alignment: .top, spacing: Spacing.l) {
                    peopleColumn
                    inviteColumn.frame(width: inviteColumnWidth)
                }
            } else {
                if canManage { groupInvite }
                peopleColumn
                if canManage { inviteExtras }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task(id: canManage) { await loadInvites() }
        .alert("Revoke this invitation?", isPresented: Binding(
            get: { inviteToRevoke != nil },
            set: { if !$0 { inviteToRevoke = nil } }
        ), presenting: inviteToRevoke) { invite in
            Button("Revoke invite", role: .destructive) { Task { await revoke(invite) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("The link and code will stop working immediately.")
        }
        .sheet(isPresented: $adding, onDismiss: { Task { await loadInvites() } }) {
            MemberEditor(save: { draft in _ = try await store.addMember(groupID: group.id, draft: draft) },
                         exclude: current.members.compactMap(\.userID))
        }
        .sheet(item: $managing) { member in
            GroupMemberEditor(groupID: group.id, member: member, isMe: member.userID == session.userID,
                              onChange: { await loadInvites() }, claimEmail: claimEmails[member.id] ?? "",
                              inviteEmail: claimEmails[member.id] ?? "")
        }
    }

    // MARK: - Group invitation

    private var inviteColumn: some View {
        VStack(alignment: .leading, spacing: Spacing.m) {
            groupInvite
            inviteExtras
        }
    }

    private var inviteExtras: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let notice { Label(notice, systemImage: "checkmark.circle").font(.subheadline) }
            if !active.isEmpty {
                SectionHeader(title: "Open invitations")
                Card(padding: 0) {
                    ForEach(active) { invite in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: Spacing.s) {
                                if let name = invite.recipientName ?? invite.memberName {
                                    Avatar(name: name, size: 32)
                                } else {
                                    Image(systemName: "link")
                                        .font(.footnote.weight(.semibold))
                                        .frame(width: 32, height: 32)
                                        .background(Palette.lime.opacity(0.45), in: Circle())
                                        .foregroundStyle(Palette.ink)
                                        .accessibilityHidden(true)
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(invite.recipientName ?? invite.memberName ?? "Group link")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(Palette.ink)
                                        .lineLimit(1)
                                    Text([invite.recipientName != nil ? "Split account" : invite.memberName != nil ? "Personal link" : "Anyone can join",
                                          invite.recipientEmail,
                                          "expires \(invite.expirationDate.formatted(.dateTime.month(.abbreviated).day()))"]
                                        .compactMap { $0 }.joined(separator: " · "))
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 0)
                                Button(role: .destructive) { inviteToRevoke = invite } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.title3)
                                        .symbolRenderingMode(.hierarchical)
                                        .foregroundStyle(.secondary)
                                        .frame(minWidth: HitTarget.minimum, minHeight: HitTarget.minimum)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(invite.memberName.map { "Revoke invite for " + $0 } ?? "Revoke group invite")
                                .disabled(revoking || sending)
                            }
                            if let email = invite.recipientEmail {
                                Button("Resend email") { Task { await resend(invite, email: email) } }
                                    .buttonStyle(GhostButton())
                                    .accessibilityLabel("Resend invitation to " + email)
                                    .disabled(sending || revoking)
                            }
                        }
                        .padding(.leading, Spacing.m)
                        .padding(.trailing, Spacing.xxs)
                        .padding(.vertical, 6)
                        if invite.id != active.last?.id { RowDivider(inset: Spacing.m + 32 + Spacing.s) }
                    }
                }
            }
            if !memberLinks.isEmpty {
                SectionHeader(title: "Member activity")
                Card(padding: 0) {
                    ForEach(memberLinks) { link in
                        HStack(spacing: Spacing.s) {
                            Image(systemName: "link")
                                .font(.system(size: 13, weight: .semibold))
                                .frame(width: 32, height: 32)
                                .background(Palette.lime.opacity(0.18), in: Circle())
                                .foregroundStyle(Palette.evergreen)
                                .accessibilityHidden(true)
                            Text(linkSummary(link))
                                .font(.subheadline)
                                .foregroundStyle(Palette.ink)
                                .lineLimit(2)
                            Spacer(minLength: 0)
                        }
                        .padding(.horizontal, Spacing.m)
                        .padding(.vertical, 10)
                        if link.id != memberLinks.last?.id { RowDivider(inset: Spacing.m + 32 + Spacing.s) }
                    }
                }
            }
            if let inviteError {
                InlineError(text: inviteError)
                Button("Reload invitations") { Task { await loadInvites() } }
                    .buttonStyle(GhostButton())
            }
        }
    }

    /// "Harris linked Arul to Arul" reads like a glitch when the placeholder
    /// and the account share a name, so that case names the account once.
    private func linkSummary(_ link: MemberLink) -> String {
        let actor = link.actorName ?? "A member"
        guard let user = link.userName, user != link.memberName else {
            return "\(actor) linked \(link.memberName) to their Split account"
        }
        return "\(actor) linked \(link.memberName) to \(user)’s Split account"
    }

    private func loadInvites() async {
        do {
            guard canManage else {
                claimEmails = [:]
                active = []
                return
            }
            async let activity = store.memberLinks(groupID: current.id)
            async let invitations = store.activeInvites(groupID: current.id)
            memberLinks = try await activity
            async let contacts = store.memberClaimEmails(groupID: current.id)
            let (newInvites, newContacts) = try await (invitations, contacts)
            active = newInvites
            claimEmails = newContacts
            let activeIDs = Set(newInvites.map(\.id))
            links = links.filter { activeIDs.contains(digest($0.value)) }
            inviteError = nil
        } catch where !SyncFailure.isCancellation(error) {
            inviteError = error.localizedDescription
        } catch {}
    }

    private func digest(_ url: URL) -> String {
        SHA256.hash(data: Data(url.lastPathComponent.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private func resend(_ invite: ActiveInvite, email: String) async {
        guard !sending else { return }
        sending = true
        notice = nil
        defer { sending = false }
        do {
            try await store.resendInvite(invite, groupID: current.id)
            notice = "Invitation resent to " + email
            await loadInvites()
        } catch {
            inviteError = error.localizedDescription
        }
    }

    private func revoke(_ invite: ActiveInvite) async {
        guard !revoking else { return }
        revoking = true
        defer { revoking = false }
        do {
            try await store.revokeInvite(invite, groupID: current.id)
            let key = invite.memberID ?? "group"
            if let url = links[key] {
                if digest(url) == invite.id { links[key] = nil }
            }
            active.removeAll { $0.id == invite.id }
            inviteError = nil
        } catch {
            inviteError = error.localizedDescription
        }
    }

    private var inviteHeading: some View {
        HStack(spacing: 12) {
            Image(systemName: current.symbol)
                .font(.system(size: 18, weight: .semibold))
                .frame(width: 44, height: 44)
                .foregroundStyle(Palette.hero)
                .background(Palette.lime, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Invite people")
                    .font(.headline)
                    .foregroundStyle(Palette.onHero)
                Text("A link, QR code or short code. Lasts 7 days.")
                    .font(.caption)
                    .foregroundStyle(Palette.lime.opacity(0.75))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var groupInvite: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let link = links["group"] {
                inviteHeading
                QRCodeView(text: link.absoluteString)
                    .frame(maxWidth: 220)
                    .frame(maxWidth: .infinity)
                    .accessibilityLabel("QR code for the group invite link")
                VStack(alignment: .leading, spacing: 4) {
                    Text("Invite code")
                        .font(.splitEyebrow)
                        .foregroundStyle(Palette.lime.opacity(0.6))
                    Text(Self.display(link.lastPathComponent))
                        .font(.title3.monospaced().weight(.semibold))
                        .foregroundStyle(Palette.onHero)
                        .textSelection(.enabled)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .accessibilityLabel("Invite code " + link.lastPathComponent)
                }
                HStack(spacing: 8) {
                    ShareLink(item: link, subject: Text("Join \(current.name) on Split"),
                              message: Text("Join \(current.name) on Split: ")) {
                        Label("Share", systemImage: "square.and.arrow.up")
                            .font(.subheadline.weight(.semibold))
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .foregroundStyle(Palette.hero)
                            .background(Palette.lime, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    copyButton(link, key: "group", onHero: true)
                    Spacer(minLength: 0)
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 16) {
                        inviteHeading
                        Spacer(minLength: 8)
                        createButton(key: "group", member: nil, title: "Create invite link", onHero: true)
                            .fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 16) {
                        inviteHeading
                        createButton(key: "group", member: nil, title: "Create invite link", onHero: true)
                    }
                }
            }
            if let error = errors["group"] { heroError(error) }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(colors: [Palette.hero, Palette.hero.opacity(0.92)], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous)
        )
        .overlay(RoundedRectangle(cornerRadius: Radius.header + 4, style: .continuous).strokeBorder(Palette.lime.opacity(0.14)))
    }

    // MARK: - People

    private var peopleColumn: some View {
        let table = standing
        return VStack(alignment: .leading, spacing: Spacing.m) {
            HStack(alignment: .center, spacing: Spacing.s) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(joined.count + placeholders.count) members").font(.headline).foregroundStyle(Palette.ink)
                    Text(placeholders.isEmpty ? "Everyone has joined" : "\(joined.count) joined · \(placeholders.count) not on Split yet")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 0)
                if canManage {
                    Button { adding = true } label: { Label("Add person", systemImage: "person.badge.plus").lineLimit(1) }
                        .buttonStyle(GhostButton())
                        .fixedSize()
                }
            }
            if !joined.isEmpty {
                Card(padding: 0) {
                    ForEach(joined) { member in
                        memberRow(member, standing: table[member.id])
                            .padding(.leading, Spacing.m)
                            .padding(.trailing, Spacing.xxs)
                            .padding(.vertical, 4)
                        if member.id != joined.last?.id { RowDivider(inset: Spacing.m + 36 + 10) }
                    }
                }
            }
            if !placeholders.isEmpty {
                SectionHeader(title: "Not on Split yet",
                              subtitle: "Invite them to claim their history")
                    .padding(.top, Spacing.xxs)
                Card(padding: 0) {
                    ForEach(placeholders) { member in
                        placeholderRow(member, standing: table[member.id])
                        if member.id != placeholders.last?.id { RowDivider(inset: Spacing.m + 36 + 10) }
                    }
                }
            }
            let archived = current.members.filter { $0.removed == true }
            if !archived.isEmpty {
                SectionHeader(title: "Removed").padding(.top, Spacing.xxs)
                Card(padding: 0) {
                    ForEach(archived) { member in
                        memberRow(member, standing: table[member.id])
                            .padding(.leading, Spacing.m)
                            .padding(.trailing, Spacing.xxs)
                            .padding(.vertical, 4)
                        if member.id != archived.last?.id { RowDivider(inset: Spacing.m + 36 + 10) }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func memberRow(_ member: Person, standing value: (paid: Int64, share: Int64, net: Int64, approximate: Bool)?) -> some View {
        HStack {
            NavigationLink(value: LedgerRoute.member(group: current.id, seat: member.id)) {
                HStack(spacing: 10) {
                    Avatar(name: member.name, size: 36, avatarURL: member.avatarURL)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(member.userID == session.userID ? "You" : member.name)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                        if let email = claimEmails[member.id] ?? member.email {
                            Text(email).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        if narrowRoster, let value, value.paid != 0 || value.share != 0 {
                            Text(paidShare(value)).font(.caption2).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        let addresses = Set(active.filter { $0.memberID == member.id }.compactMap(\.recipientEmail))
                        ForEach(addresses.sorted(), id: \.self) { email in
                            Text("Invited \(email)").font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                }
                .frame(maxWidth: .infinity, minHeight: HitTarget.minimum, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens \(member.name)’s charges")
            standingColumn(value)
                .fixedSize()
            if canManage && (!store.isDemo || member.userID == nil) {
                Button { managing = member } label: {
                    Image(systemName: "ellipsis.circle")
                        .frame(minWidth: HitTarget.minimum, minHeight: HitTarget.minimum)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Manage \(member.name)")
            }
        }
    }

    private func placeholderRow(_ member: Person, standing value: (paid: Int64, share: Int64, net: Int64, approximate: Bool)?) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            let invitable = canManage && links[member.id] == nil
            HStack(spacing: Spacing.xs) {
                memberRow(member, standing: value)
                if invitable && !narrowRoster {
                    createButton(key: member.id, member: member, title: "Invite", onHero: false)
                }
            }
            if invitable && narrowRoster {
                createButton(key: member.id, member: member, title: "Send invite link", onHero: false)
                    .padding(.leading, 46)
                    .padding(.top, -12)
            }
            if let link = links[member.id] {
                HStack(spacing: 8) {
                    ShareLink(item: link, subject: Text("Your Split invite"),
                              message: Text("\(member.name), join \(current.name) on Split: ")) {
                        Label("Share", systemImage: "square.and.arrow.up")
                    }
                    .buttonStyle(GhostButton())
                    copyButton(link, key: member.id, onHero: false)
                    Spacer(minLength: 0)
                }
                .padding(.leading, 46)
                Text("Only \(member.name) should open this link.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 46)
            }
            if let error = errors[member.id] { InlineError(text: error).font(.caption).padding(.leading, 46) }
        }
        .padding(.leading, Spacing.m)
        .padding(.trailing, Spacing.xxs)
        .padding(.vertical, 6)
    }

    // MARK: - Actions

    private func createButton(key: String, member: Person?, title: String, onHero: Bool) -> some View {
        Button {
            busy = key
            errors[key] = nil
            Task {
                defer { busy = nil }
                do { links[key] = try await store.invite(group: current, memberID: member?.id)
                await loadInvites() }
                catch { errors[key] = error.localizedDescription }
            }
        } label: {
            HStack(spacing: 6) {
                if busy == key { ProgressView().controlSize(.small).tint(onHero ? Palette.hero : Palette.ink) }
                else if onHero { Image(systemName: "link") }
                Text(busy == key ? "Creating…" : (errors[key] == nil ? title : "Try again"))
            }
            .font(.subheadline.weight(.semibold))
            .padding(.horizontal, onHero ? 16 : 14)
            .frame(minHeight: onHero ? 44 : 32)
            .foregroundStyle(onHero ? Palette.hero : Palette.evergreen)
            .background(onHero ? AnyShapeStyle(Palette.lime) : AnyShapeStyle(Palette.evergreen.opacity(0.12)), in: Capsule())
            .frame(minHeight: HitTarget.minimum)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .fixedSize()
        .disabled(busy != nil)
        .accessibilityLabel(member.map { "Invite \($0.name)" } ?? title)
    }

    private func copyButton(_ link: URL, key: String, onHero: Bool) -> some View {
        let code = link.lastPathComponent
        // Group invitations have a short code; personal ones only work as a link.
        let short = code.count <= 14
        return Button {
            UIPasteboard.general.string = short ? code : link.absoluteString
            withAnimation(.snappy) { copied = key }
            UIAccessibility.post(notification: .announcement, argument: "Copied")
        } label: {
            Label(copied == key ? "Copied" : (short ? "Copy code" : "Copy link"),
                  systemImage: copied == key ? "checkmark" : "doc.on.doc")
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .foregroundStyle(onHero ? Palette.onHero : Palette.ink)
                .background(onHero ? Palette.onHero.opacity(0.12) : Palette.raised, in: Capsule())
                .overlay(Capsule().stroke(onHero ? Palette.onHero.opacity(0.18) : Palette.line, lineWidth: 1))
                .contentTransition(.symbolEffect(.replace))
        }
        .buttonStyle(.plain)
    }

    private func heroError(_ text: String) -> some View {
        Label(text, systemImage: "exclamationmark.circle.fill")
            .font(.caption)
            .foregroundStyle(Color(red: 1, green: 0.72, blue: 0.60))
            .fixedSize(horizontal: false, vertical: true)
    }

    /// Groups a 12-character code as XXXX-XXXX-XXXX. Other tokens stay as they are.
    static func display(_ code: String) -> String {
        guard code.count == 12, !code.contains("-") else { return code }
        let chars = Array(code)
        return [0, 4, 8].map { String(chars[$0..<$0 + 4]) }.joined(separator: "-")
    }
}

/// A crisp QR code rendered with CoreImage. Dark modules on a light tile so
/// cameras read it in both appearances.
struct QRCodeView: View {
    var text: String

    var body: some View {
        Group {
            if let image = Self.image(for: text) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
            } else {
                Image(systemName: "qrcode").font(.largeTitle).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .background(Color.white, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    static func image(for text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 10, y: 10)),
              let cg = CIContext().createCGImage(output, from: output.extent) else { return nil }
        return UIImage(cgImage: cg)
    }
}
