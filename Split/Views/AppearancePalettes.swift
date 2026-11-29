import Observation
import PhotosUI
import SwiftUI
import UIKit

/// The colour palettes the web app offers, chosen separately for light and
/// dark mode. Evergreen keeps Split's hand-tuned tokens; the others derive
/// their surfaces from four base colours each, the same ones the web uses.
enum AppPalette: String, CaseIterable, Identifiable {
    case evergreen, graphite, ocean, cobalt, plum, terracotta

    var id: String { rawValue }
    var label: String { rawValue.capitalized }

    struct Base { var bg: UInt32; var surface: UInt32; var primary: UInt32; var ink: UInt32 }

    var light: Base {
        switch self {
        case .evergreen: Base(bg: 0xF7F8F5, surface: 0xFFFFFF, primary: 0x166534, ink: 0x13201A)
        case .graphite: Base(bg: 0xF6F6F5, surface: 0xFFFFFF, primary: 0x18181B, ink: 0x111111)
        case .ocean: Base(bg: 0xF5F9FA, surface: 0xFFFFFF, primary: 0x0E7490, ink: 0x0B1F26)
        case .cobalt: Base(bg: 0xF8F9FB, surface: 0xFFFFFF, primary: 0x2563EB, ink: 0x0F172A)
        case .plum: Base(bg: 0xF8F7FC, surface: 0xFFFFFF, primary: 0x6D28D9, ink: 0x1A1530)
        case .terracotta: Base(bg: 0xFAF7F2, surface: 0xFFFDFA, primary: 0xC2410C, ink: 0x1C1917)
        }
    }

    var dark: Base {
        switch self {
        case .evergreen: Base(bg: 0x0C120F, surface: 0x131B16, primary: 0x4ADE80, ink: 0xECF3EE)
        case .graphite: Base(bg: 0x0B0B0C, surface: 0x141415, primary: 0xFAFAFA, ink: 0xF5F5F4)
        case .ocean: Base(bg: 0x071216, surface: 0x0E1B21, primary: 0x22D3EE, ink: 0xE8F4F6)
        case .cobalt: Base(bg: 0x0B0E14, surface: 0x131822, primary: 0x3B82F6, ink: 0xF1F5F9)
        case .plum: Base(bg: 0x0E0B17, surface: 0x161222, primary: 0xA78BFA, ink: 0xF3F0FB)
        case .terracotta: Base(bg: 0x12100E, surface: 0x1B1815, primary: 0xFB923C, ink: 0xF6F1EB)
        }
    }

    /// Every token Split's views read, for one appearance.
    struct Tokens {
        var paper, card, raised, ink, hero, primary, lime, mint, line: UInt32
    }

    func tokens(dark isDark: Bool) -> Tokens {
        if self == .evergreen {
            return isDark
                ? Tokens(paper: 0x0C120F, card: 0x131B16, raised: 0x1A241E, ink: 0xECF3EE, hero: 0x122A20,
                         primary: 0x4ADE80, lime: 0xC9EC86, mint: 0x2B4A39, line: 0x243129)
                : Tokens(paper: 0xF7F8F5, card: 0xFFFFFF, raised: 0xEFF2EC, ink: 0x13201A, hero: 0x13201A,
                         primary: 0x166534, lime: 0xD6F294, mint: 0xC9E7D4, line: 0xE1E6DC)
        }
        let base = isDark ? dark : light
        let floor = isDark ? base.surface : base.bg
        return Tokens(
            paper: base.bg,
            card: base.surface,
            raised: Self.mix(floor, base.ink, 0.05),
            ink: base.ink,
            // The hero card stays dark in both modes.
            hero: isDark ? Self.mix(base.bg, base.primary, 0.12) : light.ink,
            primary: base.primary,
            lime: Self.mix(dark.primary, 0xFFFFFF, 0.45),
            mint: Self.mix(base.bg, base.primary, isDark ? 0.22 : 0.18),
            line: Self.mix(floor, base.ink, 0.10)
        )
    }

    /// Blends `b` into `a` by `amount`, channel by channel, in sRGB.
    static func mix(_ a: UInt32, _ b: UInt32, _ amount: Double) -> UInt32 {
        func channel(_ shift: UInt32) -> UInt32 {
            let x = Double((a >> shift) & 0xFF), y = Double((b >> shift) & 0xFF)
            return UInt32((x + (y - x) * amount).rounded()) << shift
        }
        return channel(16) | channel(8) | channel(0)
    }
}

/// The chosen palettes. Views read tokens through `Palette`, so Observation
/// redraws exactly the views that use a colour when the choice changes.
/// Only the Appearance screen writes it, on the main thread; any thread may
/// read the colours.
@Observable
final class AppAppearance: @unchecked Sendable {
    static let shared = AppAppearance()
    static let lightKey = "split.palette.light"
    static let darkKey = "split.palette.dark"

    var light: AppPalette { didSet { save() } }
    var dark: AppPalette { didSet { save() } }
    private(set) var colors: PaletteColors

    private init() {
        let defaults = UserDefaults.standard
        let light = defaults.string(forKey: Self.lightKey).flatMap(AppPalette.init(rawValue:)) ?? .evergreen
        let dark = defaults.string(forKey: Self.darkKey).flatMap(AppPalette.init(rawValue:)) ?? .evergreen
        self.light = light
        self.dark = dark
        colors = PaletteColors(light: light, dark: dark)
    }

    private func save() {
        UserDefaults.standard.set(light.rawValue, forKey: Self.lightKey)
        UserDefaults.standard.set(dark.rawValue, forKey: Self.darkKey)
        colors = PaletteColors(light: light, dark: dark)
    }
}

struct PaletteColors {
    var paper, card, raised, ink, hero, primary, lime, mint, line: Color

    init(light: AppPalette, dark: AppPalette) {
        let l = light.tokens(dark: false), d = dark.tokens(dark: true)
        paper = Color(light: l.paper, dark: d.paper)
        card = Color(light: l.card, dark: d.card)
        raised = Color(light: l.raised, dark: d.raised)
        ink = Color(light: l.ink, dark: d.ink)
        hero = Color(light: l.hero, dark: d.hero)
        primary = Color(light: l.primary, dark: d.primary)
        lime = Color(light: l.lime, dark: d.lime)
        mint = Color(light: l.mint, dark: d.mint)
        line = Color(light: l.line, dark: d.line)
    }
}

/// Mode plus a palette for each mode, like the web's Appearance settings.
struct AppearanceView: View {
    @AppStorage("split.appearance") private var mode = "system"
    @Bindable private var appearance = AppAppearance.shared

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.l) {
                Picker("Mode", selection: $mode) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }
                .pickerStyle(.segmented)
                paletteRow(title: "Light mode", selection: $appearance.light, dark: false)
                paletteRow(title: "Dark mode", selection: $appearance.dark, dark: true)
            }
            .padding(Spacing.page)
            .frame(maxWidth: 760)
            .frame(maxWidth: .infinity)
        }
        .background(AppBackground())
        .navigationTitle("Appearance")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func paletteRow(title: String, selection: Binding<AppPalette>, dark: Bool) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s) {
            SectionHeader(title: title)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 100, maximum: 160), spacing: 10)], spacing: 10) {
                ForEach(AppPalette.allCases) { palette in
                    Button {
                        withAnimation(.snappy) { selection.wrappedValue = palette }
                    } label: {
                        PaletteTile(palette: palette, dark: dark, selected: selection.wrappedValue == palette)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(palette.label) for \(title.lowercased())")
                    .accessibilityAddTraits(selection.wrappedValue == palette ? .isSelected : [])
                }
            }
        }
    }
}

/// A miniature of the palette: its page, a card with a line of text and the
/// accent, drawn in the mode it applies to.
private struct PaletteTile: View {
    var palette: AppPalette
    var dark: Bool
    var selected: Bool

    var body: some View {
        let t = palette.tokens(dark: dark)
        VStack(alignment: .leading, spacing: 8) {
            ZStack(alignment: .topLeading) {
                RoundedRectangle(cornerRadius: 10, style: .continuous).fill(Color(hex: t.paper))
                VStack(alignment: .leading, spacing: 5) {
                    Capsule().fill(Color(hex: t.ink).opacity(0.85)).frame(width: 34, height: 5)
                    RoundedRectangle(cornerRadius: 6, style: .continuous)
                        .fill(Color(hex: t.card))
                        .overlay(alignment: .leading) {
                            HStack(spacing: 4) {
                                Circle().fill(Color(hex: t.primary)).frame(width: 9, height: 9)
                                Capsule().fill(Color(hex: t.ink).opacity(0.35)).frame(width: 26, height: 4)
                            }
                            .padding(.leading, 6)
                        }
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).stroke(Color(hex: t.line)))
                        .frame(height: 22)
                    Capsule().fill(Color(hex: t.primary)).frame(width: 28, height: 10)
                }
                .padding(8)
            }
            .frame(height: 74)
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color(hex: t.line)))
            .overlay(alignment: .topTrailing) {
                if selected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.body.weight(.semibold))
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(Color(hex: t.paper), Color(hex: t.primary))
                        .padding(6)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            Text(palette.label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .padding(8)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Palette.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
            .strokeBorder(selected ? Palette.evergreen : Palette.line, lineWidth: selected ? 2 : 1))
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

/// Choose an avatar colour, upload a photo, or go back to initials, like
/// the web's account page. The photo is cropped square to 128 points.
struct AvatarPickerView: View {
    @EnvironmentObject private var store: ExpenseStore
    @EnvironmentObject private var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var photo: PhotosPickerItem?
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: Spacing.l) {
                    Avatar(name: session.displayName, size: 112, tint: Palette.evergreen, avatarURL: store.myAvatarURL)
                        .overlay {
                            if saving { ProgressView().tint(.white).frame(width: 112, height: 112).background(Circle().fill(.black.opacity(0.35))) }
                        }
                        .padding(.top, Spacing.m)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: 4), spacing: 12) {
                        ForEach(AvatarPreset.allCases) { preset in
                            let selected = store.myAvatarURL == preset.id
                            Button { save(preset.id) } label: {
                                Circle()
                                    .fill(preset.color)
                                    .frame(width: 48, height: 48)
                                    .overlay {
                                        if selected { Image(systemName: "checkmark").font(.headline.weight(.bold)).foregroundStyle(.white) }
                                    }
                                    .padding(4)
                                    .overlay(Circle().stroke(selected ? Palette.ink : Color.clear, lineWidth: 2))
                                    .frame(minWidth: HitTarget.minimum, minHeight: HitTarget.minimum)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(preset.label)
                            .accessibilityAddTraits(selected ? .isSelected : [])
                        }
                    }
                    .frame(maxWidth: 320)
                    VStack(spacing: Spacing.s) {
                        PhotosPicker(selection: $photo, matching: .images) {
                            Label("Upload photo", systemImage: "photo")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(SolidButton())
                        if store.myAvatarURL != nil {
                            Button("Use initials") { save(nil) }
                                .buttonStyle(GhostButton())
                        }
                    }
                    .frame(maxWidth: 320)
                    if let error { InlineError(text: error) }
                }
                .padding(Spacing.page)
                .frame(maxWidth: .infinity)
            }
            .background(AppBackground())
            .navigationTitle("Avatar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .disabled(saving)
            .onChange(of: photo) { _, item in
                guard let item else { return }
                Task {
                    defer { photo = nil }
                    guard let data = try? await item.loadTransferable(type: Data.self),
                          let url = Self.dataURL(from: data) else {
                        error = "Choose a JPEG, PNG or HEIC photo."
                        return
                    }
                    save(url)
                }
            }
        }
    }

    private func save(_ value: String?) {
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do { try await store.setAvatar(value) } catch { self.error = error.localizedDescription }
        }
    }

    /// The centre square of the photo at 128×128, as a JPEG data URL the
    /// server accepts.
    static func dataURL(from data: Data) -> String? {
        guard let image = UIImage(data: data) else { return nil }
        let side = min(image.size.width, image.size.height)
        guard side > 0 else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let rendered = UIGraphicsImageRenderer(size: CGSize(width: 128, height: 128), format: format).image { _ in
            let scale = 128 / side
            let drawn = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            image.draw(in: CGRect(x: (128 - drawn.width) / 2, y: (128 - drawn.height) / 2, width: drawn.width, height: drawn.height))
        }
        guard let jpeg = rendered.jpegData(compressionQuality: 0.85) else { return nil }
        return "data:image/jpeg;base64," + jpeg.base64EncodedString()
    }
}
