import SwiftUI

/// Open-source licenses for code Split adapts or links, read from the bundled
/// `docs/licenses` folder.
struct ThirdPartyNoticesView: View {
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
