// The chaosD6 iOS app: the embedded node starts first, the game's web UI (WebViewController) shows it full screen —
// the same node bundle and browser UI as the Android app's WebView HUD.
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // chaosd6://join?… started the app: the node reads it as JOIN_URI (Android: EmbeddedPeer.gd)
        NodeService.shared.start(joinURI: (launchOptions?[.url] as? URL)?.absoluteString)
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}
