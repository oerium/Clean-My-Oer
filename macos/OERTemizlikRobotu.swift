// OER Temizlik Robotu v3 — Native macOS AppKit + WKWebView Kabuğu
// Sıfır zorunlu unwrap (!), isReleasedWhenClosed = false (Dock çökmesi yok),
// arka plan kuyruğunda asenkron Node çekirdek başlatıcı (deadlock sıfır).

import Cocoa
import CryptoKit
import WebKit

final class OERAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var serverProcess: Process?
    private var updateTimer: Timer?
    private var isUpdating = false
    private let bgQueue = DispatchQueue(label: "com.oer.temizlikrobotu.backend", qos: .userInitiated)
    private let githubRepo = "oerium/Clean-My-Oer"

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        createWindow()
        startBackendAndLoadUI()
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in
            self?.checkAndAutoUpdate(interactive: false)
        }
        updateTimer = Timer.scheduledTimer(withTimeInterval: 4 * 3600, repeats: true) { [weak self] _ in
            self?.checkAndAutoUpdate(interactive: false)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window?.makeKeyAndOrderFront(nil)
        }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let proc = serverProcess, proc.isRunning {
            proc.terminate()
        }
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)

        let appMenu = NSMenu()
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "3.0.0"
        appMenu.addItem(withTitle: "OER Temizlik Robotu v\(version)", action: nil, keyEquivalent: "")
        appMenu.addItem(withTitle: "Güncellemeleri Kontrol Et…", action: #selector(handleManualUpdateCheck), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "Çıkış", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Düzenle")
        editMenu.addItem(withTitle: "Kes", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Yapıştır", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Tümünü Seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        NSApp.mainMenu = mainMenu
    }

    private func createWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1220, height: 780)
        let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]
        let win = NSWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
        win.title = "OER Temizlik Robotu"
        win.titlebarAppearsTransparent = true
        win.titleVisibility = .hidden
        win.isMovableByWindowBackground = true
        win.minSize = NSSize(width: 920, height: 620)
        win.backgroundColor = NSColor(red: 0.043, green: 0.067, blue: 0.090, alpha: 1.0)
        win.isReleasedWhenClosed = false
        win.delegate = self
        win.center()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        let wv = WKWebView(frame: rect, configuration: config)
        wv.autoresizingMask = [.width, .height]
        wv.navigationDelegate = self
        wv.setValue(false, forKey: "drawsBackground")

        win.contentView = wv
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        self.window = win
        self.webView = wv

        // Açılış yükleme ekranı
        let splash = """
        <!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B1117;color:#E2E8F0;font-family:-apple-system,sans-serif;">
        <div style="text-align:center;">
          <div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;">OER Temizlik Robotu</div>
          <div style="margin-top:8px;font-size:13px;color:#94A3B8;">Güvenli yerel çekirdek başlatılıyor...</div>
        </div></body></html>
        """
        wv.loadHTMLString(splash, baseURL: nil)
    }

    private func locateNodeBinary() -> String? {
        let candidates = [
            Bundle.main.resourceURL?.appendingPathComponent("bin/node").path,
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node"
        ].compactMap { $0 }
        for path in candidates {
            if FileManager.default.isExecutableFile(atPath: path) {
                return path
            }
        }
        return nil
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
            showError("Node.js çalışma ortamı bulunamadı. Lütfen Node.js kurun veya Electron sürümünü kullanın.")
            return
        }

        bgQueue.async { [weak self] in
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: nodeBin)
            proc.arguments = [serverScript]
            proc.currentDirectoryURL = resourceDir

            let outPipe = Pipe()
            proc.standardOutput = outPipe
            proc.standardError = Pipe()

            var buffer = Data()
            var loaded = false

            outPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let chunk = handle.availableData
                guard !chunk.isEmpty else { return }
                buffer.append(chunk)
                if !loaded, let text = String(data: buffer, encoding: .utf8), let nl = text.firstIndex(of: "\n") {
                    let line = String(text[..<nl]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if let data = line.data(using: .utf8),
                       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                       let port = json["port"] as? Int,
                       let token = json["token"] as? String {
                        loaded = true
                        outPipe.fileHandleForReading.readabilityHandler = nil
                        DispatchQueue.main.async {
                            guard let url = URL(string: "http://127.0.0.1:\(port)/?token=\(token)") else { return }
                            self?.webView?.load(URLRequest(url: url))
                        }
                    }
                }
            }

            do {
                try proc.run()
                self?.serverProcess = proc
            } catch {
                DispatchQueue.main.async {
                    self?.showError("Çekirdek başlatılamadı: \(error.localizedDescription)")
                }
            }
        }
    }

    private func showError(_ msg: String) {
        let escaped = msg.replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html><html><body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0B1117;color:#F87171;font-family:-apple-system,sans-serif;padding:24px;text-align:center;">
        <div><h2 style="margin:0 0 8px 0;">Başlatma Hatası</h2><p style="color:#CBD5E1;font-size:14px;">\(escaped)</p></div>
        </body></html>
        """
        webView?.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url,
           let host = url.host,
           host != "127.0.0.1", host != "localhost" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    @objc private func handleManualUpdateCheck() {
        checkAndAutoUpdate(interactive: true)
    }

    private func isNewerVersion(_ remote: String, than current: String) -> Bool {
        let a = remote.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(separator: ".").map { Int($0) ?? 0 }
        let b = current.trimmingCharacters(in: CharacterSet(charactersIn: "vV ")).split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0
            let y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }

    private func checkAndAutoUpdate(interactive: Bool) {
        guard !isUpdating, let latestURL = URL(string: "https://github.com/\(githubRepo)/releases/latest") else { return }
        let current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "3.0.0"
        var req = URLRequest(url: latestURL, timeoutInterval: 15)
        req.httpMethod = "HEAD"
        req.setValue("OER-Temizlik-Robotu/\(current)", forHTTPHeaderField: "User-Agent")
        req.cachePolicy = .reloadIgnoringLocalCacheData

        URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
            guard let self,
                  let finalURL = resp?.url,
                  finalURL.path.contains("/releases/tag/"),
                  let rawTag = finalURL.path.components(separatedBy: "/releases/tag/").last?.trimmingCharacters(in: CharacterSet(charactersIn: "/ ")),
                  !rawTag.isEmpty else {
                return
            }
            let remote = rawTag.trimmingCharacters(in: CharacterSet(charactersIn: "vV "))
            guard self.isNewerVersion(remote, than: current) else {
                if interactive {
                    DispatchQueue.main.async {
                        let alert = NSAlert()
                        alert.messageText = "Uygulamanız Güncel"
                        alert.informativeText = "OER Temizlik Robotu v\(current) en güncel sürümdür."
                        alert.addButton(withTitle: "Tamam")
                        alert.runModal()
                    }
                }
                return
            }

            guard let shaURL = URL(string: "https://github.com/\(self.githubRepo)/releases/download/\(rawTag)/SHA256SUMS.txt") else { return }
            URLSession.shared.dataTask(with: shaURL) { [weak self] shaData, _, _ in
                guard let self else { return }
                var zipName = "OER-Temizlik-Robotu-\(remote)-macOS-Universal.zip"
                var expectedSha: String? = nil
                if let shaData, let text = String(data: shaData, encoding: .utf8) {
                    for line in text.split(whereSeparator: \.isNewline) {
                        let parts = line.split(separator: " ", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                        if parts.count == 2 {
                            let fname = parts[1].replacingOccurrences(of: "*", with: "")
                            if fname.lowercased().hasSuffix(".zip") {
                                expectedSha = parts[0]
                                zipName = fname
                                break
                            }
                        }
                    }
                }
                let ghZip = zipName.replacingOccurrences(of: " ", with: ".")
                guard let encoded = ghZip.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
                      let zipURL = URL(string: "https://github.com/\(self.githubRepo)/releases/download/\(rawTag)/\(encoded)") else { return }
                self.performInPlaceUpdate(zipURL: zipURL, expectedSHA256: expectedSha)
            }.resume()
        }.resume()
    }

    private func performInPlaceUpdate(zipURL: URL, expectedSHA256: String?) {
        guard !isUpdating else { return }
        isUpdating = true
        URLSession.shared.downloadTask(with: zipURL) { [weak self] tmpZip, resp, err in
            guard let self else { return }
            if err != nil { self.isUpdating = false; return }
            if let http = resp as? HTTPURLResponse, http.statusCode >= 400 { self.isUpdating = false; return }
            guard let tmpZip, let data = try? Data(contentsOf: tmpZip) else { self.isUpdating = false; return }
            if let expected = expectedSHA256 {
                let actual = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
                if actual.lowercased() != expected.lowercased() { self.isUpdating = false; return }
            }
            let stageDir = FileManager.default.temporaryDirectory.appendingPathComponent("oer-clean-upd-\(UUID().uuidString)")
            do {
                try FileManager.default.createDirectory(at: stageDir, withIntermediateDirectories: true)
                let ditto = Process()
                ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
                ditto.arguments = ["-x", "-k", tmpZip.path, stageDir.path]
                try ditto.run()
                ditto.waitUntilExit()
                guard ditto.terminationStatus == 0,
                      let items = try? FileManager.default.contentsOfDirectory(at: stageDir, includingPropertiesForKeys: nil),
                      let newApp = items.first(where: { $0.pathExtension == "app" }) else {
                    self.isUpdating = false
                    return
                }
                let targetApp = Bundle.main.bundleURL.path
                let pid = ProcessInfo.processInfo.processIdentifier
                let scriptPath = stageDir.appendingPathComponent("apply_update.sh").path
                let script = """
                #!/bin/sh
                while kill -0 \(pid) 2>/dev/null; do sleep 0.2; done
                rm -rf "$1"
                mv "$2" "$1"
                xattr -dr com.apple.quarantine "$1" 2>/dev/null || true
                open "$1"
                rm -rf "$3"
                """
                try script.write(toFile: scriptPath, atomically: true, encoding: .utf8)
                try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptPath)
                let runner = Process()
                runner.executableURL = URL(fileURLWithPath: "/usr/bin/nohup")
                runner.arguments = ["/bin/sh", scriptPath, targetApp, newApp.path, stageDir.path]
                runner.standardOutput = FileHandle.nullDevice
                runner.standardError = FileHandle.nullDevice
                try runner.run()
                DispatchQueue.main.async {
                    NSApp.terminate(nil)
                }
            } catch {
                self.isUpdating = false
            }
        }.resume()
    }
}

let app = NSApplication.shared
let delegate = OERAppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
