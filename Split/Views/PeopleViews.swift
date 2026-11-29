import SwiftUI

struct MemberEditor: View {
    @EnvironmentObject private var store: ExpenseStore
    @Environment(\.dismiss) private var dismiss
    var save: (MemberDraft) async throws -> Void
    var exclude: [String] = []
    @State private var placeholder = false
    @State private var name = ""
    @State private var email = ""
    @State private var phone = ""
    @State private var results: [SplitUser]?
    @State private var busy = false
    @State private var error: String?
    private var cleanName: String { name.trimmingCharacters(in:.whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Group {
                Picker("Member type", selection:$placeholder) {
                    Text("On Split").tag(false)
                    Text("Not on Split yet").tag(true)
                }.pickerStyle(.segmented)
                if placeholder {
                    Section {
                        TextField("Name", text:$name).textContentType(.name)
                        TextField("Email (optional)", text:$email).textContentType(.emailAddress)
                            .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                        TextField("Phone (optional)", text:$phone).textContentType(.telephoneNumber).keyboardType(.phonePad)
                    } footer: { Text("Add them now. They can claim it later with an invite.") }
                } else {
                    Section("People you know") {
                        if let results {
                            if results.isEmpty {
                                Text("No available accounts").foregroundStyle(.secondary)
                                Button("Add a placeholder instead") { placeholder = true }
                            }
                            ForEach(results) { user in
                                Button { add(MemberDraft(name: user.name, userID: user.userID)) } label: {
                                    HStack(spacing: Spacing.s) {
                                        Avatar(name: user.name, size: 36)
                                        Text(user.name).font(.body.weight(.medium)).foregroundStyle(Palette.ink)
                                        Spacer()
                                        Image(systemName: "plus.circle.fill").font(.title3).foregroundStyle(Palette.evergreen)
                                    }
                                }
                                .accessibilityLabel("Add " + user.name)
                            }
                        } else if error == nil { ProgressView() }
                    }
                }
                if busy { ProgressView() }
                if let error { ErrorText(text:error) }
                }
                .listRowBackground(Palette.card)
            }
            .scrollContentBackground(.hidden)
            .background(AppBackground())
            .navigationTitle("Add person").navigationBarTitleDisplayMode(.inline)
            .disabled(busy)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() } }
                if placeholder {
                    ToolbarItem(placement:.confirmationAction) {
                        Button("Add") { add(MemberDraft(name:cleanName,email:email.isEmpty ? nil : email,phone:phone.isEmpty ? nil : phone)) }
                            .disabled(cleanName.isEmpty || cleanName.count > 60 || busy)
                    }
                }
            }
            .task {
                do { results = try await store.knownPeople().filter { !exclude.contains($0.userID) } }
                catch { self.error = error.localizedDescription }
            }
        }
    }

    private func add(_ draft: MemberDraft) {
        guard !busy else { return }
        if let email=draft.email, email.range(of:#"^[^\s@]+@[^\s@]+\.[^\s@]+$"#,options:.regularExpression)==nil {
            error="Enter a valid email address."; return
        }
        if let phone=draft.phone, phone.range(of:#"^[+0-9() .-]{3,32}$"#,options:.regularExpression)==nil {
            error="Enter a phone number including its area code."; return
        }
        busy=true; error=nil
        Task { defer {busy=false}; do { try await save(draft); dismiss() } catch { self.error=error.localizedDescription } }
    }
}

struct JoinGroupView: View {
    @EnvironmentObject private var store: ExpenseStore
    @Environment(\.dismiss) private var dismiss
    @State private var input = ""
    @State private var working = false
    @State private var error: String?
    var joined: (String) -> Void
    var body: some View {
        NavigationStack {
            Form {
                Group {
                Section {
                    TextField("Invite code or link", text:$input, axis:.vertical)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    PasteButton(payloadType: String.self) { strings in
                        if let text = strings.first { input = text.trimmingCharacters(in: .whitespacesAndNewlines) }
                    }
                    .buttonBorderShape(.capsule)
                    .tint(Palette.evergreen)
                } footer: { Text("Paste the invite link or code you were sent.") }
                if let error { ErrorText(text:error) }
                if working { ProgressView("Joining…") }
                }
                .listRowBackground(Palette.card)
            }
            .scrollContentBackground(.hidden)
            .background(AppBackground()).navigationTitle("Join group").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement:.confirmationAction) {
                        Button("Join") {
                            guard let token=ExpenseStore.inviteToken(input) else { error="Enter the full code or Split invite link."; return }
                            working=true; error=nil
                            Task {
                                defer { working=false }
                                do { let id=try await store.accept(token); dismiss(); if let id { joined(id) } }
                                catch { self.error=error.localizedDescription }
                            }
                        }.disabled(input.isEmpty || working)
                    }
                }
        }
    }
}
