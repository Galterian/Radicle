// The embedded chaosD6 node: nodejs-mobile's Node 18 (--jitless on iOS) runs nodejs-project/boot-entry.mjs on a thread
// of its own. The app bundle is read-only, so boot-entry copies the bundle into CHAOSD6_ROOT on each new version and
// runs mobile-entry.mjs from there — the Android layout (filesDir/nodejs-project + filesDir/data):
//   Application Support/chaosd6/nodejs-project/   the bundle's copy
//   Application Support/chaosd6/data/             rulebook data/*.json + profile, logs, saves (CHAOSD6_USER_DATA_DIR)
//   Application Support/chaosd6/assets/           sprites fetched from the OCI pack (CHAOSD6_ASSETS_DIR)
//   tmp/chaosd6-tmp/                              CHAOSD6_TMP, cleared at each start
// The menu, then the game, answer on 127.0.0.1:7401. node_start runs once per process.
import Foundation
import NodeMobile

final class NodeService {
    static let shared = NodeService()
    let port = 7401
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }
    private var started = false

    func start(joinURI: String? = nil) {
        guard !started else { return }
        started = true
        let fm = FileManager.default
        let root = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("chaosd6", isDirectory: true)
        let tmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("chaosd6-tmp", isDirectory: true)
        for dir in [root, tmp] { try? fm.createDirectory(at: dir, withIntermediateDirectories: true) }
        // saves and the profile are not iCloud backups of a cache: keep them, but out of the backup's size
        var rv = URLResourceValues(); rv.isExcludedFromBackup = true
        var r = root; try? r.setResourceValues(rv)
        guard let project = Bundle.main.url(forResource: "nodejs-project", withExtension: nil) else {
            NSLog("[node] nodejs-project is not in the app bundle (_tools/stage-bundle.sh)")
            return
        }
        var env = [
            "CHAOSD6_ROOT": root.path, "CHAOSD6_TMP": tmp.path, "TMPDIR": tmp.path, "HOME": root.path,
            "PEER_PORT_HTTP": String(port), "CHAOSD6_DEVICE_LABEL": "iphone", "CHAOSD6_PLATFORM": "ios",
        ]
        if let join = joinURI, join.hasPrefix("chaosd6://") { env["JOIN_URI"] = join }
        for (key, value) in env { setenv(key, value, 1) }
        let entry = project.appendingPathComponent("boot-entry.mjs").path
        let thread = Thread { NodeService.run(["node", entry]) }
        thread.name = "nodejs"
        thread.stackSize = 8 * 1024 * 1024   // V8 recurses deeper than a thread's default 512 KB
        thread.start()
    }

    /// node_start wants argv in one contiguous block (libuv's uv_setup_args reuses that memory).
    private static func run(_ args: [String]) {
        let cstrings = args.map { Array($0.utf8CString) }
        let block = UnsafeMutablePointer<CChar>.allocate(capacity: cstrings.reduce(0) { $0 + $1.count })
        var argv: [UnsafeMutablePointer<CChar>?] = []
        var offset = 0
        for s in cstrings {
            s.withUnsafeBufferPointer { (block + offset).initialize(from: $0.baseAddress!, count: $0.count) }
            argv.append(block + offset)
            offset += s.count
        }
        argv.append(nil)
        let code = argv.withUnsafeMutableBufferPointer { node_start(Int32(args.count), $0.baseAddress) }
        NSLog("[node] exited with code \(code)")
    }

    /// Calls back on the main queue with the page to open once the node answers: the start menu (GET
    /// /api/dimensions/local answers) or, when a deep link went straight into a game, the game (GET /status);
    /// nil after `timeout` seconds. The first start copies the bundle (~100 MB) before the node listens.
    func whenReady(timeout: TimeInterval = 240, _ done: @escaping (URL?) -> Void) {
        let deadline = Date().addingTimeInterval(timeout)
        let menu = URL(string: "http://127.0.0.1:\(port)/?mobile=1&menu=1")!, game = URL(string: "http://127.0.0.1:\(port)/?peer=\(port)&mobile=1")!
        func ok(_ path: String, _ then: @escaping (Bool) -> Void) {
            let req = URLRequest(url: baseURL.appendingPathComponent(path), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
            URLSession.shared.dataTask(with: req) { _, response, _ in then((response as? HTTPURLResponse)?.statusCode == 200) }.resume()
        }
        func poll() {
            ok("api/dimensions/local") { isMenu in
                if isMenu { DispatchQueue.main.async { done(menu) }; return }
                ok("status") { isGame in
                    if isGame { DispatchQueue.main.async { done(game) }; return }
                    if Date() > deadline { DispatchQueue.main.async { done(nil) }; return }
                    DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { poll() }
                }
            }
        }
        poll()
    }
}
