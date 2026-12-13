import SwiftUI
import UniformTypeIdentifiers

struct GroupPDFExportView: View {
    let groupID: String

    @EnvironmentObject private var store: ExpenseStore
    @EnvironmentObject private var fx: FXStore
    @State private var sections = GroupSummaryPDF.Sections()
    @State private var layout: GroupSummaryPDF.Layout = .receipts
    @State private var personal = false
    @State private var exporting = false
    @State private var document: LedgerExportFile?
    @State private var filename = ""
    @State private var error: String?

    private var memberID: String? {
        guard let userID = store.currentUserID else { return nil }
        return store.group(groupID)?.members.first { $0.userID == userID && $0.removed != true }?.id
    }

    var body: some View {
        Form {
            Group {
            if memberID != nil {
                Picker("Audience", selection: $personal) {
                    Text("Group").tag(false)
                    Text("Personal").tag(true)
                }
            }
            Section("Report sections") {
                Toggle("Expense totals", isOn: $sections.totals)
                Toggle("Balances and suggested payments", isOn: $sections.balances)
                Toggle("Transaction history", isOn: $sections.history)
                if sections.history {
                    if personal && memberID != nil {
                        Picker("Show", selection: $sections.includeAll) {
                            Text("Transactions involving you").tag(false)
                            Text("All transactions").tag(true)
                        }
                        Picker("Sort by", selection: $sections.historyOrder) {
                            ForEach(GroupSummaryPDF.HistoryOrder.allCases, id: \.self) { order in
                                Text(order.rawValue).tag(order)
                            }
                        }
                    }
                    Picker("History detail", selection: $layout) {
                        ForEach(GroupSummaryPDF.Layout.allCases, id: \.self) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                }
            }
            Section {
                Toggle("By category", isOn: $sections.categories)
                Toggle("By month", isOn: $sections.months)
                Toggle("By person", isOn: $sections.people)
                Toggle("Consumption by person", isOn: $sections.consumption)
            } header: {
                Text("Spending breakdowns")
            } footer: {
                Text("Amounts stay in their recorded currencies.")
            }
            Section {
                Button("Export PDF", systemImage: "square.and.arrow.up", action: export)
                    .disabled(sections.isEmpty || store.group(groupID) == nil)
            }
            if let error { Section { InlineError(text: error) } }
            }
            .listRowBackground(Palette.card)
        }
        .scrollContentBackground(.hidden)
        .background(AppBackground())
        .navigationTitle("Export PDF")
        .navigationBarTitleDisplayMode(.inline)
        .fileExporter(isPresented: $exporting, document: document, contentType: .pdf, defaultFilename: filename) { result in
            if case .failure(let error) = result { self.error = error.localizedDescription }
        }
    }

    private func export() {
        guard let group = store.group(groupID) else { return }
        error = nil
        do {
            let data = try GroupSummaryPDF.render(group: group, entries: store.entries(in: group), fx: fx,
                                                  layout: layout, sections: sections, memberID: personal ? memberID : nil)
            document = LedgerExportFile(data: data)
            filename = "\(group.name) – \(sections.history ? layout.rawValue : "Group report")" + (personal && memberID != nil ? " – Personal" : "")
            exporting = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}
