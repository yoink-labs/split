import Foundation
import Sentry

/// Sentry crash and error reporting.
///
/// Errors and crashes only: no tracing, profiling, session replay, app-hang
/// reports, screenshots, view hierarchy or PII. The SDK starts only when all of
/// these hold:
/// - the build is a Release build running on a device (TestFlight), never Debug
///   or the Simulator;
/// - the build carries an `https://` DSN (`SENTRY_DSN` build setting → `SentryDSN`
///   Info.plist key; empty in git, so the SDK stays off by default);
/// - the user has not turned off "Send crash reports" on the account screen.
///   The toggle takes effect on the next launch.
enum CrashReporting {
    static let enabledKey = "split.crashReports"

    /// Release device builds only. Debug builds and the Simulator never report.
    static var isReleaseDeviceBuild: Bool {
        #if DEBUG || targetEnvironment(simulator)
        false
        #else
        true
        #endif
    }

    /// The DSN from an Info.plist value, or nil unless it is a non-empty `https://` URL.
    static func dsn(from value: Any?) -> String? {
        guard let value = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              value.hasPrefix("https://"), value.count > "https://".count else { return nil }
        return value
    }

    static func userEnabled(_ defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: enabledKey) as? Bool ?? true
    }

    static func start(bundle: Bundle = .main) {
        guard isReleaseDeviceBuild,
              userEnabled(),
              let dsn = dsn(from: bundle.object(forInfoDictionaryKey: "SentryDSN")) else { return }
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
        SentrySDK.start { options in
            options.dsn = dsn
            // Not on the App Store yet: every Release device build is TestFlight.
            options.environment = "testflight"
            options.releaseName = "\(version)+\(build)"
            options.sendDefaultPii = false
            options.maxBreadcrumbs = 20
            options.tracesSampleRate = 0
            options.enableAutoSessionTracking = false
            options.enableAppHangTracking = false
            // HTTP error responses are not crashes; keep them off the 5k/month quota.
            options.enableCaptureFailedRequests = false
            options.attachScreenshot = false
            options.attachViewHierarchy = false
            options.sessionReplay.sessionSampleRate = 0
            options.sessionReplay.onErrorSampleRate = 0
        }
    }
}
