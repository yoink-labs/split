import Foundation
import XCTest
@testable import Split

final class ViewerDateTests: XCTestCase {
    private let west = TimeZone(identifier: "America/Los_Angeles")!
    private let east = TimeZone(identifier: "Asia/Tokyo")!

    func testActivityDayChangesWithViewerZone() throws {
        let event = try XCTUnwrap(ViewerDate.instant("2026-11-21T00:30:00.000Z"))
        XCTAssertEqual(ViewerDate.paymentStamp(event, in: west), "2026-11-20T16:30:00-08:00")
        XCTAssertEqual(ViewerDate.paymentStamp(event, in: east), "2026-11-21T09:30:00+09:00")
        XCTAssertEqual(ViewerDate.instant(ViewerDate.paymentStamp(event, in: west)), event)
        let now = try XCTUnwrap(ViewerDate.instant("2026-11-21T12:00:00Z"))
        XCTAssertEqual(ViewerDate.dayLabel(event, now: now, in: west), "Yesterday")
        XCTAssertEqual(ViewerDate.dayLabel(event, now: now, in: east), "Today")
        XCTAssertEqual(ViewerDate.dayBound(event, in: west), "2026-11-20T08:00:00.000Z")
        XCTAssertEqual(ViewerDate.dayBound(event, in: east), "2026-11-20T15:00:00.000Z")
    }

    func testDSTAndRecordedExpenseDates() throws {
        let spring = try XCTUnwrap(ViewerDate.instant("2026-03-08T12:00:00Z"))
        XCTAssertEqual(ViewerDate.dayBound(spring, in: west), "2026-03-08T08:00:00.000Z")
        XCTAssertEqual(ViewerDate.dayBound(spring, in: west, followingDay: true), "2026-03-09T07:00:00.000Z")
        let fall = try XCTUnwrap(ViewerDate.instant("2026-11-01T08:30:00Z"))
        XCTAssertEqual(ViewerDate.dayBound(fall, in: west), "2026-11-01T07:00:00.000Z")
        XCTAssertEqual(ViewerDate.dayBound(fall, in: west, followingDay: true), "2026-11-02T08:00:00.000Z")
        XCTAssertNotEqual(ViewerDate.timestamp("2026-11-01T08:30:00Z", in: west),
                          ViewerDate.timestamp("2026-11-01T09:30:00Z", in: west))
        let style = Date.FormatStyle.dateTime.year().month().day()
        XCTAssertEqual(ViewerDate.recordedDate("2026-11-21T00:30:00Z", as: style),
                       ViewerDate.recordedDate("2026-11-21", as: style))
    }
}
