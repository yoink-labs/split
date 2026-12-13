import Foundation

enum ViewerDate {
    static let utc = TimeZone(secondsFromGMT: 0)!

    /// Keep the reporter’s local day and the absolute instant in one timestamp.
    static func paymentStamp(_ date: Date, in zone: TimeZone) -> String {
        date.ISO8601Format(Date.ISO8601FormatStyle(timeZoneSeparator: .colon, timeZone: zone))
    }

    static func instant(_ stamp: String) -> Date? {
        (try? Date(stamp, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(stamp, strategy: .iso8601))
    }

    static func calendar(in zone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar
    }

    static func format(_ date: Date, as style: Date.FormatStyle, in zone: TimeZone) -> String {
        var style = style
        style.timeZone = zone
        return date.formatted(style)
    }

    static func timestamp(_ date: Date, in zone: TimeZone) -> String {
        format(date, as: .dateTime.year().month().day().hour().minute().timeZone(.specificName(.short)), in: zone)
    }

    static func timestamp(_ stamp: String, in zone: TimeZone) -> String {
        instant(stamp).map { timestamp($0, in: zone) } ?? stamp
    }

    static func civilDay(_ date: Date, in zone: TimeZone) -> Date {
        let parts = calendar(in: zone).dateComponents([.year, .month, .day], from: date)
        return calendar(in: utc).date(from: parts) ?? date
    }

    static func localDay(_ civilDay: Date, in zone: TimeZone) -> Date {
        let parts = calendar(in: utc).dateComponents([.year, .month, .day], from: civilDay)
        return calendar(in: zone).date(from: parts) ?? civilDay
    }

    static func recordedDate(_ stamp: String, as style: Date.FormatStyle) -> String {
        let day = String(stamp.prefix(10))
        return instant(day + "T00:00:00Z").map { format($0, as: style, in: utc) } ?? day
    }

    static func dayLabel(_ day: Date, now: Date, in zone: TimeZone) -> String {
        let calendar = calendar(in: zone)
        if calendar.isDate(day, inSameDayAs: now) { return String(localized: "Today") }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
           calendar.isDate(day, inSameDayAs: yesterday) { return String(localized: "Yesterday") }
        return format(day, as: .dateTime.weekday(.wide).month().day().year(), in: zone)
    }

    static func dayBound(_ day: Date, in zone: TimeZone, followingDay: Bool = false) -> String {
        let calendar = calendar(in: zone)
        let start = calendar.startOfDay(for: day)
        let bound = followingDay ? calendar.dateInterval(of: .day, for: day)?.end ?? start : start
        return bound.ISO8601Format(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }
}
