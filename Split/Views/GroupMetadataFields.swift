import SwiftUI

struct GroupMetadataFields: View {
    @Binding var description: String
    @Binding var start: Date?
    @Binding var end: Date?
    var isTrip: Bool

    var body: some View {
        TextField("Group description", text: $description, axis: .vertical)
            .lineLimit(1...4)
            .onChange(of: description) { _, value in
                if value.count > 400 { description = String(value.prefix(400)) }
            }
        if isTrip {
            dateField("Starts", selection: $start)
            dateField("Ends", selection: $end)
        }
    }

    /// One row per date: the label on the left, then a compact picker with a
    /// clear button, or a small Add button when no date is set.
    private func dateField(_ title: String, selection: Binding<Date?>) -> some View {
        HStack(spacing: Spacing.s) {
            Label(title, systemImage: "calendar")
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
            Spacer(minLength: Spacing.xs)
            if let value = selection.wrappedValue {
                DatePicker(title, selection: Binding(get: { selection.wrappedValue ?? value },
                                                      set: { selection.wrappedValue = $0 }), displayedComponents: .date)
                    .labelsHidden()
                Button { selection.wrappedValue = nil } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.body)
                        .foregroundStyle(.tertiary)
                        .frame(width: 32, height: HitTarget.minimum)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(title == "Starts" ? "Clear start date" : "Clear end date")
            } else {
                Button("Add") { selection.wrappedValue = Date() }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.evergreen)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 34)
                    .background(Palette.evergreen.opacity(0.12), in: Capsule())
                    .buttonStyle(.plain)
                    .frame(minHeight: HitTarget.minimum)
                    .accessibilityLabel(title == "Starts" ? "Add start date" : "Add end date")
            }
        }
    }
}
