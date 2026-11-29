import SwiftUI

private struct ConnectedComputer: Decodable, Identifiable {
    let id: String
    let name: String
    let last_used: Double?
    let scope: String?
    let is_remote: Int?
    let capabilities: [String]?

    /// The web's access label, so you know what a token can reach before revoking it.
    var access: String {
        scope == "finance"
            ? (capabilities?.contains("charges:write") == true ? "Finance (reads expenses, updates card charges)" : "Finance (read-only)")
            : is_remote == 1 ? "Remote MCP token" : "CLI & local MCP"
    }
}

private struct IssuedToken: Decodable {
    let token: String
}

/// The web's setup snippets, so a computer can be connected from the phone.
private enum SetupClient: String, CaseIterable, Identifiable {
    case terminal = "Terminal", claudeCode = "Claude Code", claudeDesktop = "Claude Desktop", cursor = "Cursor", codex = "Codex", remote = "Remote MCP"
    var id: String { rawValue }
    static let mcpURL = "https://split-api.yoinklabs.dev/mcp"
    var file: String {
        switch self {
        case .terminal, .claudeCode: "Terminal"
        case .claudeDesktop: "claude_desktop_config.json"
        case .cursor: "~/.cursor/mcp.json"
        case .codex: "~/.codex/config.toml"
        case .remote: "Streamable HTTP"
        }
    }
    var code: String {
        let local = "{\n  \"mcpServers\": {\n    \"split\": {\n      \"command\": \"/path/to/split-finance\",\n      \"args\": [\"mcp\"]\n    }\n  }\n}"
        switch self {
        case .terminal: return "brew install yoink-labs/tap/split\nsplit-finance login"
        case .claudeCode: return "claude mcp add split -- \"$(command -v split-finance)\" mcp"
        case .claudeDesktop, .cursor: return local
        case .codex: return "[mcp_servers.split]\ncommand = \"/path/to/split-finance\"\nargs = [\"mcp\"]"
        case .remote: return "\(Self.mcpURL)\nAuthorization: Bearer <SPLIT_TOKEN>"
        }
    }
    var note: String {
        switch self {
        case .terminal: "Then enter the code it shows under Connect a computer."
        case .claudeCode: "Run it in your project, then open /mcp."
        case .claudeDesktop: "Settings → Developer → Edit Config."
        case .cursor, .codex: "Install and sign in with Terminal first."
        case .remote: "Create a token below and use it in place of <SPLIT_TOKEN>."
        }
    }
}

private struct CodeSnippet: View {
    var label: String
    var code: String
    @State private var copied = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(label).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                Spacer()
                Button(copied ? "Copied" : "Copy") {
                    UIPasteboard.general.string = code
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
                }
                .font(.caption.weight(.semibold))
                .buttonStyle(.borderless)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code)
                    .font(.system(.footnote, design: .monospaced))
                    .textSelection(.enabled)
                    .fixedSize()
                    .padding(10)
            }
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Palette.raised))
        }
    }
}

private struct ComputerReview: Decodable {
    let name: String
    let scope: String?
    let capabilities: [String]?
}

struct DeviceAccessView: View {
    @Environment(\.timeZone) private var timeZone
    @EnvironmentObject private var store: ExpenseStore
    @State private var computers: [ConnectedComputer] = []
    @State private var code = ""
    @State private var review: ComputerReview?
    @State private var revoke: ConnectedComputer?
    @State private var busy = false
    @State private var message = ""
    @State private var tokenName = ""
    @State private var issued: String?
    @State private var client: SetupClient = .terminal

    private func perform(_ action: @escaping () async throws -> Void) {
        guard !busy else { return }
        busy = true
        message = ""
        Task { @MainActor in
            defer { busy = false }
            do { try await action() } catch { message = error.localizedDescription }
        }
    }

    private func refresh() async throws {
        guard !store.isDemo else { return }
        let data = try await store.request(path: "/v1/device/tokens")
        computers = try JSONDecoder().decode([ConnectedComputer].self, from: data)
    }

    var body: some View {
        Form {
            Group {
            // Device access is a live-account screen; the background matches the rest of the app.

            Section("Setup") {
                Picker("Client", selection: $client) {
                    ForEach(SetupClient.allCases) { Text($0.rawValue).tag($0) }
                }
                CodeSnippet(label: client.file, code: client.code)
                Text(client.note).font(.caption).foregroundStyle(.secondary)
            }
            Section {
                TextField("Device code", text: $code)
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .accessibilityIdentifier("device-code")
                    .onChange(of: code) { review = nil }
                if let review {
                    if review.scope == "finance", review.capabilities?.contains("charges:write") == true {
                        Text("Allow Finance to view your shares, payments, and receipts, and to set the amount your card actually charged on foreign expenses you recorded and paid? Everyone’s converted shares follow that amount, and each change is kept in the expense’s charged amount history.")
                    } else if review.scope == "finance" {
                        Text("Allow Finance to view your shares, payments, and receipts?")
                    } else {
                        Text("Allow \(review.name) to read and change your Split groups and expenses?")
                    }
                    Button("Approve computer") {
                        perform {
                            _ = try await store.request(path: "/v1/device/approve", body: JSONEncoder().encode(["code":code]))
                            self.review = nil
                            code = ""
                            message = "Approved. Return to the app where you got your code."
                            try await refresh()
                        }
                    }
                } else {
                    Button("Review computer") {
                        perform {
                            guard !store.isDemo else { throw LedgerError.invalid("Sign in to connect a computer.") }
                            let submitted = code
                            let data = try await store.request(path: "/v1/device/review", body: JSONEncoder().encode(["code":submitted]))
                            if code == submitted { review = try JSONDecoder().decode(ComputerReview.self, from: data) }
                        }
                    }.disabled(code.filter { !$0.isWhitespace && $0 != "-" }.count != 8)
                }
            } header: {
                Text("Connect a computer")
            } footer: {
                Text("Enter the code from split-finance login or a connected app.")
            }
            if !message.isEmpty { Text(message) }
            Section {
                if let issued {
                    Text(store.isDemo ? "Sample token, for preview only." : "Save this token now. It’s only shown once.")
                        .font(.subheadline.weight(.semibold))
                    CodeSnippet(label: "Token", code: issued)
                    Button("Done") { self.issued = nil }
                } else {
                    TextField("Token name, like Codex on my laptop", text: $tokenName)
                        .textInputAutocapitalization(.sentences)
                    Button("Create token") {
                        perform {
                            let name = tokenName.trimmingCharacters(in: .whitespacesAndNewlines)
                            if store.isDemo {
                                issued = "split_demo_" + UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
                            } else {
                                let data = try await store.request(path: "/v1/device/tokens", body: JSONEncoder().encode(["name": name]))
                                issued = try JSONDecoder().decode(IssuedToken.self, from: data).token
                                try await refresh()
                            }
                            tokenName = ""
                        }
                    }
                    .disabled(tokenName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            } header: {
                Text("Remote MCP token")
            } footer: {
                Text("Lets a client read and change your groups and expenses.")
            }
            Section("Authorized computers") {
                if computers.isEmpty { Text("No connected computers").foregroundStyle(.secondary) }
                ForEach(computers) { computer in
                    VStack(alignment: .leading) {
                        Text(computer.name)
                        Text(computer.access).font(.caption).foregroundStyle(.secondary)
                        if let used = computer.last_used {
                            Text("Last used \(ViewerDate.timestamp(Date(timeIntervalSince1970: used / 1000), in: timeZone))").font(.caption)
                        }
                        Button("Revoke access", role: .destructive) { revoke = computer }
                    }
                }
            }
            }
            .listRowBackground(Palette.card)
        }
        .scrollContentBackground(.hidden)
        .background(AppBackground())
        .disabled(busy)
        .navigationTitle("AI & CLI")
        .task { do { try await refresh() } catch { message = error.localizedDescription } }
        .refreshable { do { try await refresh() } catch { message = error.localizedDescription } }
        .alert("Revoke computer access?", isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } }), presenting: revoke) { device in
            Button("Revoke", role: .destructive) {
                perform {
                    _ = try await store.request(path: "/v1/device/revoke", body: JSONEncoder().encode(["id":device.id]))
                    try await refresh()
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { device in Text("\(device.name) will need a new code to reconnect.") }
    }
}
