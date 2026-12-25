// Clean My OER — Native macOS AppKit + WKWebView Kabuğu
// - Gömülü Node.js çekirdeği (Contents/Resources/bin/node), stderr günlüğe yazılır (pipe kilitlenmesi yok)
// - Tek güncelleme hattı: arka planda indirir, SHA-256 ZORUNLU (fail-closed), Zip-Slip ve imza denetimi,
//   işlem sürerken asla kapatmaz; uygulama kapanırken veya arka planda boştayken yedekli (geri alınabilir) kurar.
// - Eski "OER Temizlik Robotu.app" adından "Clean My OER.app" adına kendiliğinden geçiş.

import Cocoa
import CryptoKit
import WebKit

#if MAC25_ISOLATED
private let kAppDisplayName = "Clean My OER Mac25"
private let kAppBundleFileName = "Clean-My-OER-Mac25.app"
private let kMac25Isolated = true
#else
private let kAppDisplayName = "Clean My OER"
private let kAppBundleFileName = "Clean My OER.app"
private let kMac25Isolated = false
#endif
private let kLegacyBundleFileNames = ["OER Temizlik Robotu.app"]
private let kGithubRepo = "oerium/Clean-My-Oer"

// MARK: - Günlük

enum OERLog {
    static let dir: URL = {
        let logFolder = kMac25Isolated ? "Library/Logs/CleanMyOER-Mac25" : "Library/Logs/OERTemizlikRobotu"
        let d = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(logFolder, isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        return d
    }()
    static let shellLog = dir.appendingPathComponent("shell.log")
    static let backendLog = dir.appendingPathComponent("backend.log")
    private static let queue = DispatchQueue(label: "com.oer.temizlikrobotu.log")

    static func write(_ message: String) {
        queue.async {
            let line = "\(ISO8601DateFormatter().string(from: Date())) \(message)\n"
            rotateIfNeeded(shellLog)
            if let h = try? FileHandle(forWritingTo: shellLog) {
                h.seekToEndOfFile()
                h.write(Data(line.utf8))
                try? h.close()
            } else {
                try? Data(line.utf8).write(to: shellLog)
            }
        }
    }

    static func rotateIfNeeded(_ url: URL, limit: Int = 2 * 1024 * 1024) {
        guard let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? Int, size > limit else { return }
        let old = url.appendingPathExtension("1")
        try? FileManager.default.removeItem(at: old)
        try? FileManager.default.moveItem(at: url, to: old)
    }
}

// MARK: - Uygulama

final class OERAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var serverProcess: Process?
    private var backendPort: Int?
    private var backendToken: String?
    private var uiLoaded = false
    private let bgQueue = DispatchQueue(label: "com.oer.temizlikrobotu.backend", qos: .userInitiated)
    let updater = OERUpdater(repo: kGithubRepo)

    func applicationDidFinishLaunching(_ notification: Notification) {
        if !kMac25Isolated {
            if migrateBundleNameIfNeeded() { return } // yeni adla yeniden açılıyor
            cleanupLegacyCopies()
        }
        setupMainMenu()
        createWindow()
        startBackendAndLoadUI()
        if !kMac25Isolated {
            updater.delegate = self
            updater.start()
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { window?.makeKeyAndOrderFront(nil) }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        // Hazır bekleyen güncelleme varsa uygulama kapanırken sessizce kurulur (yeniden açılmaz)
        if !kMac25Isolated {
            updater.applyStagedUpdateOnQuit()
        }
        if let proc = serverProcess, proc.isRunning { proc.terminate() }
    }

    // MARK: Ad geçişi (OER Temizlik Robotu -> Clean My OER)

    /// Eski adla kurulu paket kendini "Clean My OER.app" olarak yeniden adlandırır ve yeni yoldan açılır.
    private func migrateBundleNameIfNeeded() -> Bool {
        let current = Bundle.main.bundleURL
        guard kLegacyBundleFileNames.contains(current.lastPathComponent) else { return false }
        let target = current.deletingLastPathComponent().appendingPathComponent(kAppBundleFileName)
        let fm = FileManager.default
        guard fm.isWritableFile(atPath: current.deletingLastPathComponent().path) else { return false }
        if fm.fileExists(atPath: target.path) {
            // Yeni adlı kopya zaten varsa ve en az bu sürüm kadar yeniyse ona geç, eskiyi Çöp Kutusuna at
            let otherVersion = Bundle(url: target)?.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
            let myVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
            if OERUpdater.isNewer(myVersion, than: otherVersion) { return false }
            NSWorkspace.shared.recycle([current], completionHandler: nil)
            NSWorkspace.shared.openApplication(at: target, configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
            NSApp.terminate(nil)
            return true
        }
        do {
            try fm.moveItem(at: current, to: target)
            OERLog.write("Paket adı güncellendi: \(current.lastPathComponent) -> \(kAppBundleFileName)")
            let cfg = NSWorkspace.OpenConfiguration()
            cfg.createsNewApplicationInstance = true
            NSWorkspace.shared.openApplication(at: target, configuration: cfg) { _, _ in
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
            return true
        } catch {
            OERLog.write("Paket adı güncellenemedi: \(error.localizedDescription)")
            return false
        }
    }

    /// Eski güncelleyicinin yanına kurduğu eski adlı kopyayı (aynı Bundle ID, daha eski/aynı sürüm) Çöp Kutusuna taşır.
    private func cleanupLegacyCopies() {
        let current = Bundle.main.bundleURL
        guard current.lastPathComponent == kAppBundleFileName else { return }
        let myId = Bundle.main.bundleIdentifier
        let myVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        for name in kLegacyBundleFileNames {
            let legacy = current.deletingLastPathComponent().appendingPathComponent(name)
            guard FileManager.default.fileExists(atPath: legacy.path),
                  let b = Bundle(url: legacy), b.bundleIdentifier == myId else { continue }
            let v = b.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
            if !OERUpdater.isNewer(v, than: myVersion) {
                NSWorkspace.shared.recycle([legacy], completionHandler: nil)
                OERLog.write("Eski kopya Çöp Kutusuna taşındı: \(legacy.path)")
            }
        }
    }

    // MARK: Menü ve pencere

    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "\(kAppDisplayName) v\(OERUpdater.currentVersion)", action: nil, keyEquivalent: "")
        appMenu.addItem(withTitle: "Güncellemeleri Kontrol Et…", action: #selector(handleManualUpdateCheck), keyEquivalent: "")
        appMenu.addItem(withTitle: "Günlük Klasörünü Aç", action: #selector(openLogsFolder), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "\(kAppDisplayName) Uygulamasından Çık", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Düzenle")
        editMenu.addItem(withTitle: "Kes", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Yapıştır", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Tümünü Seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Pencere")
        windowMenu.addItem(withTitle: "Küçült", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Kapat", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
    }

    private func createWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1220, height: 780)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable]
        let win = NSWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
        win.title = kAppDisplayName
        win.titlebarAppearsTransparent = false
        win.titleVisibility = .visible
        win.isMovable = true
        win.minSize = NSSize(width: 920, height: 620)
        win.backgroundColor = NSColor(red: 0.043, green: 0.067, blue: 0.090, alpha: 1.0)
        win.isReleasedWhenClosed = false
        win.delegate = self
        win.center()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        // F-17: Dosya/klasör seçici köprüsü (Parçalayıcı "Dosya Seç" ve İstisna Listesi macOS'ta da çalışır)
        let bridgeJS = """
        window.OERNative = {
          mode: 'macos-native',
          pickFiles: () => window.webkit.messageHandlers.oerNative.postMessage({ action: 'pickFiles' }),
          checkUpdate: () => window.webkit.messageHandlers.oerNative.postMessage({ action: "checkUpdate" }),
          pickDirectory: () => window.webkit.messageHandlers.oerNative.postMessage({ action: 'pickDirectory' }),
          openExternal: (url) => window.webkit.messageHandlers.oerNative.postMessage({ action: 'openExternal', url: String(url || '') })
        };
        """
        config.userContentController.addUserScript(WKUserScript(source: bridgeJS, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "oerNative")

        let wv = WKWebView(frame: rect, configuration: config)
        wv.autoresizingMask = [.width, .height]
        wv.navigationDelegate = self
        wv.setValue(false, forKey: "drawsBackground")

        win.contentView = wv
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        self.window = win
        self.webView = wv

        let splash = """
        <!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B1117;color:#E2E8F0;font-family:-apple-system,sans-serif;">
        <div style="text-align:center;">
          <div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;">\(kAppDisplayName)</div>
          <div style="margin-top:8px;font-size:13px;color:#94A3B8;">Güvenli yerel çekirdek başlatılıyor...</div>
        </div></body></html>
        """
        wv.loadHTMLString(splash, baseURL: nil)
    }

    // MARK: JS köprüsü

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else {
            replyHandler(nil, "Geçersiz istek")
            return
        }
        // Yalnızca kendi yerel arayüzümüzden gelen istekler kabul edilir
        guard let host = message.frameInfo.request.url?.host, host == "127.0.0.1" else {
            replyHandler(nil, "Yetkisiz kaynak")
            return
        }
        switch action {
        case "pickFiles":
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = true
            panel.beginSheetModal(for: window ?? NSWindow()) { resp in
                replyHandler(resp == .OK ? panel.urls.map { $0.path } : [], nil)
            }
        case "checkUpdate":
            handleManualUpdateCheck()
            replyHandler(true, nil)
        case "pickDirectory":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = false
            panel.beginSheetModal(for: window ?? NSWindow()) { resp in
                replyHandler(resp == .OK ? panel.urls.first?.path : nil, nil)
            }
        case "openExternal":
            if let s = body["url"] as? String, let url = URL(string: s), ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(url)
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }
        default:
            replyHandler(nil, "Bilinmeyen işlem")
        }
    }

    // MARK: Çekirdek (Node.js)

    private func locateNodeBinary() -> String? {
        let candidates = [
            Bundle.main.resourceURL?.appendingPathComponent("bin/node").path,
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ].compactMap { $0 }
        return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }
    }

    private func startBackendAndLoadUI() {
        guard let resourceDir = Bundle.main.resourceURL?.appendingPathComponent("app") else {
            showError("Uygulama kaynak klasörü bulunamadı.")
            return
        }
        let serverScript = resourceDir.appendingPathComponent("core/server.mjs").path
        guard FileManager.default.fileExists(atPath: serverScript) else {
            showError("Çekirdek sunucu dosyası eksik: core/server.mjs")
            return
        }
        guard let nodeBin = locateNodeBinary() else {
            showError("Gömülü Node.js çalışma ortamı bulunamadı. Lütfen uygulamayı yeniden indirin.")
            return
        }

        bgQueue.async { [weak self] in
            guard let self else { return }
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: nodeBin)
            proc.arguments = [serverScript]
            proc.currentDirectoryURL = resourceDir
            var env = ProcessInfo.processInfo.environment
            env["OER_SHELL"] = "macos-native"
            if kMac25Isolated {
                env["OER_MAC25_ISOLATED"] = "1"
                #if MAC25_REV7
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                env["OER_CONFIG_DIR"] = "\(home)/Library/Application Support/CleanMyOER-Mac25-Rev7"
                env["OER_LOG_DIR"] = "\(home)/Library/Logs/CleanMyOER-Mac25-Rev7"
                #elseif MAC25_REV6
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                env["OER_CONFIG_DIR"] = "\(home)/Library/Application Support/CleanMyOER-Mac25-Rev6"
                env["OER_LOG_DIR"] = "\(home)/Library/Logs/CleanMyOER-Mac25-Rev6"
                #elseif MAC25_REV5
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                env["OER_CONFIG_DIR"] = "\(home)/Library/Application Support/CleanMyOER-Mac25-Rev5"
                env["OER_LOG_DIR"] = "\(home)/Library/Logs/CleanMyOER-Mac25-Rev5"
                #elseif MAC25_REV4
                let home = FileManager.default.homeDirectoryForCurrentUser.path
                env["OER_CONFIG_DIR"] = "\(home)/Library/Application Support/CleanMyOER-Mac25-Rev4"
                env["OER_LOG_DIR"] = "\(home)/Library/Logs/CleanMyOER-Mac25-Rev4"
                #endif
            }
            proc.environment = env

            // F-11: stderr sürekli günlük dosyasına akar; 64 KB pipe dolup Node kilitlenmez
            OERLog.rotateIfNeeded(OERLog.backendLog)
            if !FileManager.default.fileExists(atPath: OERLog.backendLog.path) {
                FileManager.default.createFile(atPath: OERLog.backendLog.path, contents: nil)
            }
            if let errHandle = try? FileHandle(forWritingTo: OERLog.backendLog) {
                errHandle.seekToEndOfFile()
                proc.standardError = errHandle
            } else {
                proc.standardError = FileHandle.nullDevice
            }

            let outPipe = Pipe()
            proc.standardOutput = outPipe
            var buffer = Data()
            outPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let chunk = handle.availableData
                if chunk.isEmpty { handle.readabilityHandler = nil; return }
                guard let self, !self.uiLoaded else { return } // açılıştan sonra çıktı okunup atılır
                buffer.append(chunk)
                guard let text = String(data: buffer, encoding: .utf8), let nl = text.firstIndex(of: "\n") else { return }
                let line = String(text[..<nl]).trimmingCharacters(in: .whitespacesAndNewlines)
                guard let data = line.data(using: .utf8),
                      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let port = json["port"] as? Int,
                      let token = json["token"] as? String else { return }
                self.uiLoaded = true
                UpdateExchange.confirmStartup()
                self.backendPort = port
                self.backendToken = token
                DispatchQueue.main.async {
                    guard let url = URL(string: "http://127.0.0.1:\(port)/?token=\(token)") else { return }
                    self.webView?.load(URLRequest(url: url))
                }
            }

            // F-11: Çekirdek erken kapanırsa sonsuz yükleme ekranı yerine anlaşılır hata
            proc.terminationHandler = { [weak self] p in
                guard let self else { return }
                OERLog.write("Çekirdek kapandı (kod \(p.terminationStatus))")
                DispatchQueue.main.async {
                    if !self.uiLoaded {
                        self.showError("Çekirdek başlatılamadı (kod \(p.terminationStatus)). Ayrıntılar: ~/Library/Logs/OERTemizlikRobotu/backend.log")
                    } else if !self.updater.isApplying {
                        self.showError("Yerel çekirdek beklenmedik şekilde kapandı. Lütfen uygulamayı yeniden başlatın.")
                    }
                }
            }

            do {
                try proc.run()
                self.serverProcess = proc
            } catch {
                DispatchQueue.main.async { self.showError("Çekirdek başlatılamadı: \(error.localizedDescription)") }
                return
            }

            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
                guard let self, !self.uiLoaded else { return }
                self.showError("Çekirdek 15 saniye içinde yanıt vermedi. Ayrıntılar: ~/Library/Logs/OERTemizlikRobotu/backend.log")
            }
        }
    }

    private func showError(_ msg: String) {
        let escaped = msg.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B1117;color:#F87171;font-family:-apple-system,sans-serif;padding:24px;text-align:center;">
        <div><h2 style="margin:0 0 8px 0;">Başlatma Hatası</h2><p style="color:#CBD5E1;font-size:14px;">\(escaped)</p></div>
        </body></html>
        """
        webView?.loadHTMLString(html, baseURL: nil)
    }

    /// Çekirdeğe meşguliyet sorar (tarama/temizlik sürerken güncelleme uygulanmaz).
    func queryBackendBusy(_ completion: @escaping (_ busy: Bool) -> Void) {
        guard let port = backendPort, let token = backendToken,
              let url = URL(string: "http://127.0.0.1:\(port)/api/busy") else { completion(false); return }
        var req = URLRequest(url: url, timeoutInterval: 5)
        req.setValue(token, forHTTPHeaderField: "X-Auth-Token")
        URLSession.shared.dataTask(with: req) { data, _, err in
            guard err == nil, let data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { completion(true); return }
            let busy = (json["busy"] as? Bool) ?? true
            let idleMs = (json["idleMs"] as? Double) ?? 0
            completion(busy || idleMs < 30_000)
        }.resume()
    }

    // MARK: Gezinme güvenliği (F-09)

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "about" || (scheme == "http" && url.host == "127.0.0.1") {
            decisionHandler(.allow)
            return
        }
        if scheme == "http" || scheme == "https" {
            NSWorkspace.shared.open(url) // yalnızca web bağlantıları dışarıda açılır
        }
        decisionHandler(.cancel) // file:, x-apple.systempreferences:, javascript: vb. engellenir
    }

    @objc private func handleManualUpdateCheck() { updater.checkNow(interactive: true) }

    @objc private func openLogsFolder() { NSWorkspace.shared.open(OERLog.dir) }
}

// MARK: - Güncelleyici

protocol OERUpdaterHost: AnyObject {
    func queryBackendBusy(_ completion: @escaping (_ busy: Bool) -> Void)
}

extension OERAppDelegate: OERUpdaterHost {}

final class OERUpdater {
    static var currentVersion: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0" }

    weak var delegate: OERUpdaterHost?
    private let repo: String
    private var timer: Timer?
    private var idleTimer: Timer?
    private var busyChecking = false
    private(set) var isApplying = false
    private var working = false
    private var staged: (app: URL, stageDir: URL, version: String)?

    init(repo: String) { self.repo = repo }

    /// Uçtan uca test için yalnızca yerel (127.0.0.1) yayın beslemesine izin verilir; aksi halde GitHub kullanılır.
    private var feedBase: String {
        #if OTA_TEST
        if let f = ProcessInfo.processInfo.environment["OER_UPDATE_FEED"], f.hasPrefix("http://127.0.0.1:") {
            return f.hasSuffix("/") ? String(f.dropLast()) : f
        }
        #endif
        return "https://github.com/\(repo)"
    }
    private var fastMode: Bool { feedBase.hasPrefix("http://127.0.0.1:") }

    static func isNewer(_ remote: String, than current: String) -> Bool {
        let a = remote.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(separator: ".").map { Int($0) ?? 0 }
        let b = current.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0
            let y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    func start() {
        DispatchQueue.main.asyncAfter(deadline: .now() + (fastMode ? 2 : 20)) { [weak self] in self?.checkNow(interactive: false) }
        timer = Timer.scheduledTimer(withTimeInterval: 3 * 3600, repeats: true) { [weak self] _ in self?.checkNow(interactive: false) }
        // Hazır güncelleme varken: uygulama arka plandayken ve çekirdek boştayken sessizce kur
        idleTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.tryApplyWhenIdle() }
    }

    func checkNow(interactive: Bool) {
        if staged != nil {
            if interactive {
                alert("Güncelleme Hazır", "Yeni sürüm indirildi ve doğrulandı. Uygulamayı kapattığınızda otomatik kurulacak.")
            }
            return
        }
        guard !working else { return }
        working = true
        OERLog.write("Güncelleme denetleniyor (v\(OERUpdater.currentVersion))")
        resolveLatestTag { [weak self] tag in
            guard let self else { return }
            guard let tag else {
                self.working = false
                if interactive { self.alert("Bağlantı Yok", "Güncelleme sunucusuna ulaşılamadı. Daha sonra yeniden denenecek.") }
                return
            }
            let remote = tag.trimmingCharacters(in: CharacterSet(charactersIn: "vV "))
            guard OERUpdater.isNewer(remote, than: OERUpdater.currentVersion) else {
                self.working = false
                if interactive { self.alert("Uygulamanız Güncel", "\(kAppDisplayName) v\(OERUpdater.currentVersion) en güncel sürümdür.") }
                return
            }
            self.downloadAndStage(tag: tag, version: remote, interactive: interactive)
        }
    }

    private func resolveLatestTag(_ completion: @escaping (String?) -> Void) {
        guard let url = URL(string: "\(feedBase)/releases/latest") else { completion(nil); return }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.httpMethod = "HEAD"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("Clean-My-OER/\(OERUpdater.currentVersion)", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { _, resp, err in
            if let err { OERLog.write("Sürüm denetimi başarısız: \(err.localizedDescription)") }
            guard let finalURL = resp?.url, finalURL.path.contains("/releases/tag/"),
                  let raw = finalURL.path.components(separatedBy: "/releases/tag/").last?
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/ ")), raw.range(of: #"^v?[0-9]+\.[0-9]+\.[0-9]+$"#, options: .regularExpression) != nil else {
                completion(nil)
                return
            }
            completion(raw.removingPercentEncoding ?? raw)
        }.resume()
    }

    private func downloadAndStage(tag: String, version: String, interactive: Bool) {
        let base = "\(feedBase)/releases/download/\(tag)/"
        guard let sumsURL = URL(string: base + "SHA256SUMS.txt") else { working = false; return }
        URLSession.shared.dataTask(with: URLRequest(url: sumsURL, timeoutInterval: 30)) { [weak self] data, resp, _ in
            guard let self else { return }
            // Fail-closed: SHA256SUMS.txt yoksa veya macOS paketi listede yoksa güncelleme YAPILMAZ
            guard let http = resp as? HTTPURLResponse, http.statusCode == 200,
                  let data, data.count <= 262144, let text = String(data: data, encoding: .utf8),
                  let entry = OERUpdater.pickMacZip(fromSums: text), entry.name == "Clean-My-OER-\(version)-macOS-Universal.zip" else {
                OERLog.write("Güncelleme atlandı: SHA256SUMS.txt alınamadı veya macOS paketi yok (\(tag))")
                self.finish(interactive, "Güncelleme doğrulanamadı; güvenlik nedeniyle kurulmadı.")
                return
            }
            let ghName = entry.name.replacingOccurrences(of: " ", with: ".")
            guard let encoded = ghName.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
                  let zipURL = URL(string: base + encoded) else { self.finish(interactive, nil); return }
            URLSession.shared.downloadTask(with: zipURL) { tmp, resp, err in
                guard err == nil, let tmp, let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
                    OERLog.write("Güncelleme indirilemedi: \(err?.localizedDescription ?? "HTTP hata")")
                    self.finish(interactive, "Güncelleme indirilemedi; daha sonra yeniden denenecek.")
                    return
                }
                do {
                    let staged = try self.verifyAndExtract(zip: tmp, expectedSHA256: entry.sha, version: version)
                    DispatchQueue.main.async {
                        self.staged = staged
                        self.working = false
                        OERLog.write("Güncelleme hazır: v\(version)")
                        if interactive {
                            self.alert("Güncelleme Hazır", "v\(version) indirildi ve doğrulandı. Uygulamayı kapattığınızda otomatik kurulacak.")
                        }
                        self.tryApplyWhenIdle()
                    }
                } catch {
                    OERLog.write("Güncelleme reddedildi: \(error.localizedDescription)")
                    self.finish(interactive, "Güncelleme doğrulamadan geçemedi ve kurulmadı.")
                }
            }.resume()
        }.resume()
    }

    private func finish(_ interactive: Bool, _ message: String?) {
        DispatchQueue.main.async {
            self.working = false
            if interactive, let message { self.alert("Güncelleme", message) }
        }
    }

    /// SHA256SUMS.txt içinden TEK macOS .zip satırını seçer (64 hex zorunlu).
    static func pickMacZip(fromSums text: String) -> (sha: String, name: String)? {
        var found: [(String, String)] = []
        for line in text.split(whereSeparator: \.isNewline) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard let space = trimmed.firstIndex(of: " ") else { continue }
            let sha = String(trimmed[..<space]).lowercased()
            var name = String(trimmed[space...]).trimmingCharacters(in: .whitespaces)
            if name.hasPrefix("*") { name.removeFirst() }
            guard sha.count == 64, sha.allSatisfy({ $0.isHexDigit }) else { continue }
            if name.lowercased().hasSuffix(".zip") && name.lowercased().contains("macos") { found.append((sha, name)) }
        }
        return found.count == 1 ? (found[0].0, found[0].1) : nil
    }

    private struct UpdateError: LocalizedError {
        let errorDescription: String?
        init(_ m: String) { errorDescription = m }
    }

    private func run(_ path: String, _ args: [String]) -> (status: Int32, out: String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return (-1, "") }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return (p.terminationStatus, String(data: data, encoding: .utf8) ?? "")
    }

    private func sha256(of url: URL) throws -> String {
        let h = try FileHandle(forReadingFrom: url)
        defer { try? h.close() }
        var hasher = SHA256()
        while true {
            let chunk = h.readData(ofLength: 4 * 1024 * 1024)
            if chunk.isEmpty { break }
            hasher.update(data: chunk)
        }
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    private func verifyAndExtract(zip tmp: URL, expectedSHA256: String, version: String) throws -> (app: URL, stageDir: URL, version: String) {
        let fm = FileManager.default
        let bundleURL = Bundle.main.bundleURL
        // Hedefle aynı diskte geçici klasör: taşıma atomik yeniden adlandırmadır (farklı disk / EXDEV yok)
        let stageDir = try fm.url(for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: bundleURL, create: true)
            .appendingPathComponent("clean-my-oer-update-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: stageDir, withIntermediateDirectories: true)
        let zipURL = stageDir.appendingPathComponent("update.zip")
        do {
            try fm.moveItem(at: tmp, to: zipURL)
        } catch {
            // Farklı diskler (EXDEV) arasında moveItem başarısız olursa kopyala + doğrula + sil yedeği
            try fm.copyItem(at: tmp, to: zipURL)
            try? fm.removeItem(at: tmp)
        }

        func fail(_ m: String) -> Error { try? fm.removeItem(at: stageDir); return UpdateError(m) }

        guard try sha256(of: zipURL) == expectedSHA256.lowercased() else { throw fail("SHA-256 eşleşmedi") }

        // Zip-Slip: tüm girdiler tek bir .app klasörü altında ve göreli olmalı
        let list = run("/usr/bin/zipinfo", ["-1", zipURL.path])
        guard list.status == 0 else { throw fail("Arşiv listelenemedi") }
        // ditto --sequesterRsrc kaynak çatallarını __MACOSX/ altına koyar; bunlar yok sayılır
        let entries = list.out.split(whereSeparator: \.isNewline).map(String.init).filter { !$0.hasPrefix("__MACOSX/") }
        guard let first = entries.first, let topSub = first.split(separator: "/").first, topSub.hasSuffix(".app") else {
            throw fail("Arşivde .app bulunamadı")
        }
        let top = String(topSub)
        for e in entries where e.hasPrefix("/") || e.split(separator: "/").contains("..") || !(e == top || e.hasPrefix(top + "/")) {
            throw fail("Güvensiz arşiv girdisi: \(e)")
        }

        let extractDir = stageDir.appendingPathComponent("x", isDirectory: true)
        try fm.createDirectory(at: extractDir, withIntermediateDirectories: true)
        guard run("/usr/bin/ditto", ["-x", "-k", zipURL.path, extractDir.path]).status == 0 else { throw fail("Arşiv açılamadı") }
        let newApp = extractDir.appendingPathComponent(top)

        // Kimlik ve sürüm denetimi: başka bir uygulama veya eski sürüm kurulamaz
        guard let nb = Bundle(url: newApp), nb.bundleIdentifier == Bundle.main.bundleIdentifier else { throw fail("Paket kimliği uyuşmuyor") }
        let nv = nb.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        guard nv == version, OERUpdater.isNewer(nv, than: OERUpdater.currentVersion) else { throw fail("Paket sürümü uyuşmuyor (\(nv))") }
        guard run("/usr/bin/codesign", ["--verify", "--deep", "--strict", newApp.path]).status == 0 else { throw fail("Kod imzası doğrulanamadı") }
        guard fm.isExecutableFile(atPath: newApp.appendingPathComponent("Contents/Resources/bin/node").path) else { throw fail("Pakette Node.js çalışma ortamı yok") }
        try? fm.removeItem(at: zipURL)
        return (newApp, stageDir, version)
    }

    /// Uygulama arka plandayken ve çekirdek ≥30 sn boştayken hazır güncellemeyi uygular ve sessizce yeniden açar.
    private func tryApplyWhenIdle() {
        guard staged != nil, !isApplying, !busyChecking else { return }
        guard !NSApp.isActive else { return } // kullanıcı şu an uygulamayı kullanıyorsa dokunma
        busyChecking = true
        delegate?.queryBackendBusy { [weak self] busy in
            DispatchQueue.main.async {
                guard let self else { return }
                self.busyChecking = false
                guard !busy, !NSApp.isActive else { return }
                self.apply(relaunch: true)
            }
        }
    }

    func applyStagedUpdateOnQuit() {
        guard staged != nil, !isApplying else { return }
        apply(relaunch: false, terminate: false)
    }

    private func apply(relaunch: Bool, terminate: Bool = true) {
        guard let staged else { return }
        let target = Bundle.main.bundleURL
        guard FileManager.default.isWritableFile(atPath: target.deletingLastPathComponent().path) else {
            OERLog.write("Güncelleme kurulamadı: \(target.deletingLastPathComponent().path) yazılabilir değil")
            return
        }
        isApplying = true
        do {
            try UpdateExchange.schedule(staged.app, version: staged.version, relaunch: relaunch)
            self.staged = nil
            if terminate { NSApp.terminate(nil) }
        } catch {
            isApplying = false
            OERLog.write("Güncelleme betiği başlatılamadı: \(error.localizedDescription)")
        }
    }

    private func alert(_ title: String, _ text: String) {
        DispatchQueue.main.async {
            let a = NSAlert()
            a.messageText = title
            a.informativeText = text
            a.addButton(withTitle: "Tamam")
            a.runModal()
        }
    }
}

// SIGTERM (ör. sistem araçları, testler) düzgün kapanış olarak işlenir: hazır güncelleme kurulur, çekirdek kapatılır
signal(SIGTERM, SIG_IGN)
let sigtermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
sigtermSource.setEventHandler { NSApp.terminate(nil) }
sigtermSource.resume()

UpdateExchange.runIfRequested()
let app = NSApplication.shared
let delegate = OERAppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()

// The helper runs from this bundle before AppKit starts. It rechecks the candidate after the original process exits.
enum UpdateExchange {
    private static let fm = FileManager.default
    private static var target: URL { Bundle.main.bundleURL }
    private static var backup: URL {
        target.deletingLastPathComponent().appendingPathComponent("." + target.lastPathComponent + ".previous")
    }
    private static var logDirectory: URL {
        fm.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/" + (Bundle.main.bundleIdentifier ?? "OER"))
    }

    static func log(_ message: String) {
        try? fm.createDirectory(at: logDirectory, withIntermediateDirectories: true)
        let url = logDirectory.appendingPathComponent("updater.log")
        let line = Data("\(Date()) \(message)\n".utf8)
        if let file = try? FileHandle(forWritingTo: url) {
            defer { try? file.close() }
            file.seekToEndOfFile()
            file.write(line)
        } else { try? line.write(to: url) }
    }

    static func confirmStartup() {
        let args = CommandLine.arguments
        guard let index = args.firstIndex(of: "--oer-health"), index + 1 < args.count,
              let token = UUID(uuidString: args[index + 1]) else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) {
            let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
            try? version.write(to: logDirectory.appendingPathComponent(token.uuidString), atomically: true, encoding: .utf8)
        }
    }

    private static func executableDigest(_ url: URL) throws -> String {
        let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
        return Data(SHA256.hash(data: bytes)).base64EncodedString()
    }

    static func schedule(_ next: URL, version: String, relaunch: Bool) throws {
        guard let executable = Bundle(url: next)?.executableURL else { throw CocoaError(.fileNoSuchFile) }
        let digest = try executableDigest(executable)
        let child = Process()
        child.executableURL = Bundle.main.executableURL
        child.arguments = ["--oer-exchange", String(getpid()), next.path, version, relaunch ? "1" : "0", digest]
        child.standardOutput = FileHandle.nullDevice
        child.standardError = FileHandle.nullDevice
        try child.run()
        log("Scheduled \(version)")
    }

    private static func openApp(_ token: UUID) -> Bool {
        let open = Process()
        open.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        open.arguments = ["-g", "-n", target.path, "--args", "--oer-health", token.uuidString]
        do { try open.run() } catch { return false }
        open.waitUntilExit()
        return open.terminationStatus == 0
    }

    static func runIfRequested() {
        let args = CommandLine.arguments
        guard args.dropFirst().first == "--oer-exchange" else { return }
        guard args.count == 7, let pid = Int32(args[2]), pid > 1 else { exit(1) }
        let next = URL(fileURLWithPath: args[3])
        let version = args[4]
        for _ in 0..<300 {
            if kill(pid, 0) != 0 { break }
            usleep(200000)
        }
        guard kill(pid, 0) != 0, errno == ESRCH else { log("Exit timeout"); exit(1) }
        guard let bundle = Bundle(url: next), next.pathExtension == "app",
              let executable = bundle.executableURL, (try? executableDigest(executable)) == args[6],
              bundle.bundleIdentifier == Bundle.main.bundleIdentifier,
              bundle.infoDictionary?["CFBundleShortVersionString"] as? String == version,
              let current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String,
              version.compare(current, options: .numeric) == .orderedDescending else {
            log("Identity mismatch"); exit(1)
        }
        let verify = Process()
        verify.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
        verify.arguments = ["--verify", "--deep", "--strict", next.path]
        do { try verify.run() } catch { log(error.localizedDescription); exit(1) }
        verify.waitUntilExit()
        guard verify.terminationStatus == 0,
              renamex_np(next.path, target.path, UInt32(RENAME_SWAP)) == 0 else {
            log("Exchange failed \(errno)")
            if args[5] == "1" { _ = openApp(UUID()) }
            exit(1)
        }
        log("Installed \(version)")
        if args[5] == "1" {
            let token = UUID()
            let marker = logDirectory.appendingPathComponent(token.uuidString)
            if openApp(token) {
                for _ in 0..<240 {
                    if (try? String(contentsOf: marker, encoding: .utf8)) == version {
                        try? fm.removeItem(at: marker)
                        try? fm.removeItem(at: next)
                        log("Startup confirmed \(version)")
                        exit(0)
                    }
                    usleep(250000)
                }
            }
            if renamex_np(next.path, target.path, UInt32(RENAME_SWAP)) == 0 {
                log("Rolled back \(version)")
                _ = openApp(UUID())
            } else { log("Recovery copy at \(next.path)") }
            exit(1)
        }
        // Normal quit must stay closed. Preserve the previous build for recovery.
        do {
            let saved = backup
            if fm.fileExists(atPath: saved.path) {
                guard Bundle(url: saved)?.bundleIdentifier == Bundle.main.bundleIdentifier else {
                    log("Backup conflict, previous build at \(next.path)")
                    exit(0)
                }
                guard renamex_np(next.path, saved.path, UInt32(RENAME_SWAP)) == 0 else {
                    log("Previous build at \(next.path)")
                    exit(0)
                }
            } else {
                try fm.moveItem(at: next, to: saved)
            }
            log("Previous build at \(saved.path)")
        } catch { log("Previous build at \(next.path)") }
        exit(0)
    }
}
