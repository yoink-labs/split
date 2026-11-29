import SwiftUI

enum AppTab: Hashable {
    case home, groups, friends, analytics, activity, you
}

struct MainView: View {
    @EnvironmentObject var session: SessionStore
    @EnvironmentObject var store: ExpenseStore
    @State private var tab: AppTab = .home
    @Environment(\.horizontalSizeClass) private var size

    /// Activity is hidden at compact width. The selection handed to the tab
    /// view must never name a hidden tab, even for the one render in which the
    /// device folds, or UIKit asserts. Keeping `tab` itself lets unfolding
    /// return to Activity.
    private var selection: Binding<AppTab> {
        Binding(
            get: { size == .compact && tab == .activity ? .home : tab },
            set: { tab = $0 }
        )
    }

    var body: some View {
        TabView(selection: selection) {
            Tab("Home", systemImage: "house", value: AppTab.home) {
                DashboardView()
            }
            .badge((store.state.snapshot.disputes ?? []).filter(\.canResolve).count)
            Tab("Groups", systemImage: "person.3", value: AppTab.groups) {
                GroupsView()
            }
            .badge(store.invitationCount)
            Tab("Friends", systemImage: "person.2", value: AppTab.friends) {
                FriendsView()
            }
            Tab("Analytics", systemImage: "chart.bar.xaxis", value: AppTab.analytics) {
                AnalyticsTab()
            }
            // Six tabs overflow into More on a phone, so compact widths reach
            // Activity from Home instead. iPad and the iPhone Duo inner display keep it.
            Tab("Activity", systemImage: "clock.arrow.circlepath", value: AppTab.activity) {
                ActivityFeedView()
            }
            .hidden(size == .compact)
            Tab("You", systemImage: "person.crop.circle", value: AppTab.you) {
                AccountView()
            }
        }
        .tint(Palette.evergreen)
        .onChange(of: store.joinedGroupID) { _, id in
            if id != nil { tab = .groups }
        }
    }
}
