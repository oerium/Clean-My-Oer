// OER Temizlik Robotu v3 — Native macOS AppKit + WKWebView Kabuğu
// Sıfır zorunlu unwrap (!), isReleasedWhenClosed = false (Dock çökmesi yok),
// arka plan kuyruğunda asenkron Node çekirdek başlatıcı (deadlock sıfır).

import Cocoa
import WebKit

final class OERAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    private var window: NSWindow?
    private var webView: WKWebView?
    private var serverProcess: Process?
    private let bgQueue = DispatchQueue(label: "com.oer.temizlikrobotu.backend", qos: .userInitiated)

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        createWindow()
        startBackendAndLoadUI()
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
}

let app = NSApplication.shared
let delegate = OERAppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
