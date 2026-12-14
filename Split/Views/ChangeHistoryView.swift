import SwiftUI
import UIKit

struct ChangeHistoryView: View {
    @Environment(\.timeZone) private var timeZone
    @State private var now = Date.now
    @EnvironmentObject private var store: ExpenseStore
    let group: ExpenseGroup
    var expense: LedgerEntry?
    @State private var events: [ChangeHistoryEvent] = []
    @State private var next: Int?
    @State private var member = ""
    @State private var type = ""
    @State private var dateRange = false
    @State private var through = ViewerDate.civilDay(.now, in: .current)
    @State private var from = ViewerDate.calendar(in: ViewerDate.utc).date(
        byAdding: .day, value: -30, to: ViewerDate.civilDay(.now, in: .current)
    ) ?? .now
    @State private var error: String?
    @State private var loading = true
    @State private var restoring = false

    private var filters: [URLQueryItem] {
        if let expense { return [URLQueryItem(name: "expense", value: expense.id)] }
        var filters: [URLQueryItem] = []
        if !member.isEmpty { filters.append(URLQueryItem(name: "member", value: member)) }
        if !type.isEmpty { filters.append(URLQueryItem(name: "type", value: type)) }
        if dateRange {
            filters.append(URLQueryItem(name: "since", value: ViewerDate.dayBound(ViewerDate.localDay(from, in: timeZone), in: timeZone)))
            filters.append(URLQueryItem(name: "until", value: ViewerDate.dayBound(ViewerDate.localDay(through, in: timeZone), in: timeZone, followingDay: true)))
        }
        return filters
    }

    private struct DaySection: Identifiable {
        let id: Date?
        let events: [ChangeHistoryEvent]
    }

    private var days: [DaySection] {
        let calendar = ViewerDate.calendar(in: timeZone)
        let grouped = Dictionary(grouping: events) {
            ViewerDate.instant($0.timestamp).map { calendar.startOfDay(for: $0) }
        }
        return grouped.map { DaySection(id: $0.key, events: $0.value) }
            .sorted { ($0.id ?? .distantPast) > ($1.id ?? .distantPast) }
    }

    var body: some View {
        Group {
            if expense != nil {
                Card {
                    VStack(alignment: .leading, spacing: 12) {
                        SectionHeader(title: "History")
                        timeline
                    }
                }
            } else {
                List {
                    Section("Filters") {
                        Picker("Person", selection: $member) {
                            Text("Everyone").tag("")
                            ForEach(group.members) { person in Text(person.name).tag(person.id) }
                        }
                        Picker("Type", selection: $type) {
                            Text("All changes").tag("")
                            Text("Expenses").tag("expense")
                            Text("Receipts").tag("receipt")
                            Text("Refunds").tag("refund")
                            Text("Credits").tag("credit")
                            Text("Payments").tag("settlement")
                            Text("Members").tag("member")
                            Text("Group settings").tag("group")
                        }
                        Toggle("Filter by date", isOn: $dateRange)
                        if dateRange {
                            DatePicker("From", selection: $from, in: ...through, displayedComponents: .date)
                                .environment(\.timeZone, ViewerDate.utc)
                            DatePicker("Through", selection: $through, in: from..., displayedComponents: .date)
                                .environment(\.timeZone, ViewerDate.utc)
                        }
                    }
                    timeline
                }
                .navigationTitle("Activity")
                .refreshable { await load(reset: true) }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in now = .now }
        .task(id: filters) { await load(reset: true) }
        .onChange(of: expense) { _, _ in Task { await load(reset: true) } }
    }

    @ViewBuilder private var timeline: some View {
        if let error { InlineError(text: error) }
        if store.isDemo {
            Text("History is available in synced groups.").foregroundStyle(.secondary)
        } else if loading && events.isEmpty {
            ProgressView("Loading changes")
        } else if events.isEmpty && error == nil {
            Text("No changes recorded.").foregroundStyle(.secondary)
        }
        if expense == nil {
            ForEach(days) { day in
                Section {
                    ForEach(day.events) { activityRow($0) }
                } header: {
                    Text(day.id.map { ViewerDate.dayLabel($0, now: now, in: timeZone) } ?? "Date unavailable")
                }
            }
        } else {
            ForEach(events) { row($0) }
        }
        if next != nil {
            Button("Earlier changes") { Task { await load(reset: false) } }.disabled(loading)
        }
    }

    @ViewBuilder private func activityRow(_ event: ChangeHistoryEvent) -> some View {
        let entryID = store.entries.contains { $0.id == event.entity && $0.groupID == group.id }
            ? event.entity : event.expense
        if let entryID, store.entries.contains(where: { $0.id == entryID && $0.groupID == group.id }) {
            NavigationLink(value: LedgerRoute.entry(group: group.id, id: entryID)) { row(event) }
        } else if event.type == "member" && group.members.contains(where: { $0.id == event.entity }) {
            NavigationLink(value: LedgerRoute.member(group: group.id, seat: event.entity)) { row(event) }
        } else if event.type == "group" && event.action != "delete" {
            NavigationLink { GroupTools(group: group) } label: { row(event) }
        } else {
            NavigationLink { recordedChange(event) } label: { row(event) }
        }
    }

    private func recordedChange(_ event: ChangeHistoryEvent) -> some View {
        List {
            row(event)
            if event.type == "expense" && event.action == "delete" && event.actor == store.currentUserID {
                if store.entries.contains(where: { $0.id == event.entity }) {
                    NavigationLink("Open expense", value: LedgerRoute.entry(group: group.id, id: event.entity))
                } else {
                    Button("Restore expense") {
                        Task { await restoreExpense(event.entity) }
                    }
                    .disabled(restoring)
                }
            }
            if let error { InlineError(text: error) }
        }
        .navigationTitle(event.title ?? "Recorded change")
    }

    private func restoreExpense(_ id: String) async {
        guard !restoring else { return }
        restoring = true
        error = nil
        defer { restoring = false }
        do {
            _ = try await store.request(path: "/v1/entries/\(id)/restore", body: Data("{}".utf8))
            await store.sync()
            await load(reset: true)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func row(_ event: ChangeHistoryEvent) -> some View {
        let name = event.actorName ?? (event.actor == nil ? (event.action == "recurring" ? "Split" : "Unknown actor") : "Group member")
        let title = event.title ?? (event.type == "group" ? group.name : event.type)
        let amountEdit = expense != nil && event.action == "edit" && event.changes["amount"]?.before != nil
        let fields = event.changes.keys.filter { field in
            if event.payment != nil { return ["status", "notes", "createdAt"].contains(field) }
            return !amountEdit || field != "amount"
        }.sorted()
        return VStack(alignment: .leading, spacing: 5) {
            if let payment = event.payment {
                let sender = group.members.first { $0.id == payment.from }?.name ?? "Former member"
                let recipient = group.members.first { $0.id == payment.to }?.name ?? "Former member"
                let amount = Money.display(payment.amount, event.currency ?? group.currency)
                let actor = payment.creator ? "\(name) (group creator)" : name
                Text("\(actor) \(event.verb) a payment of \(amount) from \(sender) to \(recipient).")
                    .font(.subheadline.weight(.semibold))
            } else if amountEdit, let change = event.changes["amount"] {
                let old = display(change.before, field: "amount", event: event, after: false)
                let new = display(change.after, field: "amount", event: event, after: true)
                Text("\(name) changed the amount from \(old) to \(new).").font(.subheadline.weight(.semibold))
            } else {
                Text("\(name) \(event.verb) \(title).").font(.subheadline.weight(.semibold))
            }
            if let timestamp = ViewerDate.instant(event.timestamp) {
                Text(ViewerDate.timestamp(timestamp, in: timeZone))
                    .font(.caption).foregroundStyle(.secondary)
            }
            if let reason = event.reason {
                Text("Reason: \(reason)").font(.subheadline)
            }
            ForEach(fields, id: \.self) { field in
                if let change = event.changes[field] {
                    let before = display(change.before, field: field, event: event, after: false)
                    let after = display(change.after, field: field, event: event, after: true)
                    Text(change.before == nil && (field != "phase" || event.action != "edit")
                         ? "\(ChangeHistoryEvent.label(field)): \(after)"
                         : "\(ChangeHistoryEvent.label(field)): \(before) → \(after)")
                        .font(.footnote)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 5)
    }

    private func display(_ value: HistoryValue?, field: String, event: ChangeHistoryEvent, after: Bool) -> String {
        if field == "phase" {
            guard let raw = value?.string else { return "Automatic" }
            return TripPhase(rawValue: raw)?.title ?? raw
        }
        guard let value else { return "None" }
        let currencyField = field == "chargedAmount" ? "chargedCurrency" : "currency"
        let changedCurrency = event.changes[currencyField]
        let code = (after ? changedCurrency?.after : changedCurrency?.before)?.string
            ?? (field == "chargedAmount" ? event.chargedCurrency : event.currency) ?? group.currency
        func name(_ id: String) -> String { group.members.first { $0.id == id }?.name ?? id }
        switch (field, value) {
        case ("status", .text("pending")) where event.type == "settlement": return "Awaiting approval"
        case ("status", .text("approved")) where event.type == "settlement": return "Approved"
        case ("status", .text("declined")) where event.type == "settlement": return "Reversed"
        case ("amount", .integer(let cents)), ("chargedAmount", .integer(let cents)): return Money.text(cents, code)
        case ("paidBy", .text(let id)), ("canonicalMember", .text(let id)): return name(id)
        case ("kind", .text("trip")): return "Trip"
        case ("kind", .text("home")): return "Long-term / Home"
        case ("kind", .text("friend")): return "Friends tab"
        case ("createdAt", .text(let date)), ("startDate", .text(let date)), ("endDate", .text(let date)):
            return ViewerDate.recordedDate(date, as: .dateTime.year().month().day())
        case ("archivedAt", .text(let stamp)), ("removedAt", .text(let stamp)),
             ("reportedAt", .text(let stamp)), ("resolvedAt", .text(let stamp)):
            return ViewerDate.timestamp(stamp, in: timeZone)
        case ("participants", .list(let ids)): return ids.map { name($0.description) }.joined(separator: ", ")
        case ("splits", .list(let parts)), ("payers", .list(let parts)):
            return parts.map { part in
                guard case .object(let fields) = part, let id = fields["memberID"]?.string,
                      case .integer(let cents) = fields["amount"] else { return part.description }
                let share = "\(name(id)) \(Money.text(cents, code))"
                guard case .integer(let nights) = fields["nights"] else { return share }
                if case .object(let stay) = fields["stay"],
                   let start = stay["start"]?.string, let end = stay["end"]?.string {
                    return "\(share) (\(nights) nights, \(start) to \(end))"
                }
                return "\(share) (\(nights) nights)"
            }.joined(separator: ", ")
        default: return value.description
        }
    }

    private func load(reset: Bool) async {
        guard !store.isDemo, reset || !loading else { return }
        var query = filters
        if reset {
            events = []
            next = nil
        } else if let next {
            query.append(URLQueryItem(name: "before", value: String(next)))
        }
        loading = true
        error = nil
        defer { if !Task.isCancelled { loading = false } }
        do {
            let page = try await store.changeHistory(groupID: group.id, query: query)
            guard !Task.isCancelled, filters == query || !reset && query.dropLast().elementsEqual(filters) else { return }
            if reset { events = page.events } else { events += page.events }
            next = page.next
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}
