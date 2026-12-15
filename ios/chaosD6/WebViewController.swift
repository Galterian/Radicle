// The node's web UI full screen (the Android app's MobileHudWebView): a splash until the node answers, then the start
// menu (?mobile=1&menu=1; launcher.js goes on to ?peer=7401&mobile=1 itself). Links to other sites open in Safari; a
// crashed web content process is reloaded; confirm() / alert() / prompt() are native dialogs (WKWebView has none of
// its own: confirm would always say no); sounds play without a tap (the speech balloons' TTS).
import UIKit
import WebKit

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
    private var webView: WKWebView!
    private let splash = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private static let page = UIColor(red: 0x14 / 255.0, green: 0x10 / 255.0, blue: 0x0C / 255.0, alpha: 1)
    private static let gold = UIColor(red: 0xF1 / 255.0, green: 0xC2 / 255.0, blue: 0x7D / 255.0, alpha: 1)

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var prefersHomeIndicatorAutoHidden: Bool { true }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.page

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()   // localStorage kept (UI settings)
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = Self.page
        webView.scrollView.backgroundColor = Self.page
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        if #available(iOS 16.4, *) { webView.isInspectable = true }   // Safari → Develop: the page's console on a Mac
        webView.isHidden = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: safe.topAnchor), webView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor), webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])

        splash.text = "chaosD6\nstarting the game…"
        splash.numberOfLines = 0
        splash.textAlignment = .center
        splash.textColor = Self.gold
        splash.font = .monospacedSystemFont(ofSize: 17, weight: .semibold)
        spinner.color = Self.gold
        for v in [splash, spinner] as [UIView] { v.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(v) }
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            splash.centerXAnchor.constraint(equalTo: view.centerXAnchor), splash.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 16),
        ])
        spinner.startAnimating()

        NodeService.shared.whenReady { [weak self] url in
            guard let self else { return }
            if let url { self.webView.load(URLRequest(url: url)) } else { self.spinner.stopAnimating(); self.splash.text = "The game did not start.\nClose the app and open it again." }
        }
    }

    // MARK: navigation
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme else { return decisionHandler(.allow) }
        let local = url.host == "127.0.0.1" || url.host == "localhost"
        if (scheme == "http" || scheme == "https") && !local && action.targetFrame?.isMainFrame != false {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }   // target="_blank"
        return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.isHidden = false
        splash.isHidden = true
        spinner.stopAnimating()
    }
    // Only a node that cannot be reached is retried (the menu closes its port before the peer opens it: a Dimension
    // launch can land in that gap), on the page that failed; a navigation cancelled by the next one is not.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        NSLog("[web] navigation failed: \(e.domain) \(e.code) \(e.localizedDescription)")
        let unreachable: Set<Int> = [NSURLErrorCannotConnectToHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorNotConnectedToInternet]
        guard e.domain == NSURLErrorDomain, unreachable.contains(e.code) else { return }
        let failed = (e.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? NodeService.shared.baseURL
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.webView.load(URLRequest(url: failed)) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        NSLog("[web] the web content process ended (memory?): reloading the page")
        webView.reload()
    }

    // MARK: alert / confirm / prompt
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }
}
