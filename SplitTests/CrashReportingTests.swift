import XCTest
import Sentry
@testable import Split

final class CrashReportingTests: XCTestCase {
    func testOnlyHTTPSDSNsCount() {
        XCTAssertNil(CrashReporting.dsn(from: nil))
        XCTAssertNil(CrashReporting.dsn(from: ""))
        XCTAssertNil(CrashReporting.dsn(from: "   "))
        XCTAssertNil(CrashReporting.dsn(from: "$(SENTRY_DSN)"))
        XCTAssertNil(CrashReporting.dsn(from: "https://"))
        XCTAssertNil(CrashReporting.dsn(from: "http://key@example.invalid/1"))
        XCTAssertEqual(CrashReporting.dsn(from: " https://key@example.invalid/1 "), "https://key@example.invalid/1")
    }

    func testToggleDefaultsOn() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: #function))
        defaults.removePersistentDomain(forName: #function)
        XCTAssertTrue(CrashReporting.userEnabled(defaults))
        defaults.set(false, forKey: CrashReporting.enabledKey)
        XCTAssertFalse(CrashReporting.userEnabled(defaults))
        defaults.removePersistentDomain(forName: #function)
    }

    /// The test host already ran `SplitApp.init`, so this checks the real launch path:
    /// Debug and Simulator builds never start Sentry, even when the build has a DSN.
    func testSDKStaysOffInDebugAndSimulator() {
        XCTAssertFalse(CrashReporting.isReleaseDeviceBuild)
        CrashReporting.start()
        XCTAssertFalse(SentrySDK.isEnabled)
    }
}
