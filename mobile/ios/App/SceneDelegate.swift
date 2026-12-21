import UIKit

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.backgroundColor = UIColor(red: 0.02, green: 0.027, blue: 0.059, alpha: 1)
        let initialRoute = connectionOptions.shortcutItem.flatMap { route(for: $0) }
        window.rootViewController = WebViewController(initialRoute: initialRoute)
        window.makeKeyAndVisible()
        self.window = window
    }

    func windowScene(
        _ windowScene: UIWindowScene,
        performActionFor shortcutItem: UIApplicationShortcutItem,
        completionHandler: @escaping (Bool) -> Void
    ) {
        guard let controller = window?.rootViewController as? WebViewController,
              let route = route(for: shortcutItem) else {
            completionHandler(false)
            return
        }
        controller.openRoute(route)
        completionHandler(true)
    }

    private func route(for shortcutItem: UIApplicationShortcutItem) -> String? {
        if let route = shortcutItem.userInfo?["route"] as? String, route.hasPrefix("/") {
            return route
        }
        switch shortcutItem.type {
        case "com.silvermoon.terminal.mobile.characters": return "/characters"
        case "com.silvermoon.terminal.mobile.weapons": return "/weapons"
        case "com.silvermoon.terminal.mobile.foods": return "/foods"
        case "com.silvermoon.terminal.mobile.enemies": return "/enemies"
        default: return nil
        }
    }
}
