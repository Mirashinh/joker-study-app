import AppKit
import WebKit

final class JokerStudy: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView?
    private var worker: Process?
    private var control: FileHandle?
    private var address: URL?
    private var session = UUID().uuidString + UUID().uuidString
    private var closing = false

    private let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Joker Study", isDirectory: true)

    func applicationDidFinishLaunching(_ notification: Notification) {
        makeMenu()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Joker Study"
        window.minSize = NSSize(width: 760, height: 540)
        window.center()
        window.setFrameAutosaveName("JokerStudyWindow")
        window.isReleasedWhenClosed = false
        showStatus("Opening Joker Study…")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        do {
            try start()
        } catch {
            showStatus("Joker Study could not open. Check that your user account can write to Application Support.", retry: true)
        }
    }

    private func showStatus(_ message: String, retry: Bool = false) {
        webView = nil
        let view = NSView()
        let label = NSTextField(wrappingLabelWithString: message)
        label.alignment = .center
        label.font = .systemFont(ofSize: 17, weight: .medium)
        let stack = NSStackView(views: [label])
        stack.orientation = .vertical
        stack.spacing = 16
        if retry {
            let button = NSButton(title: "Try Again", target: self, action: #selector(restart))
            stack.addView(button, in: .bottom)
        } else {
            let progress = NSProgressIndicator()
            progress.style = .spinning
            progress.startAnimation(nil)
            stack.addView(progress, in: .bottom)
        }
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
        ])
        window.contentView = view
    }

    @objc private func restart() {
        if let address, worker?.isRunning == true {
            openWebView(address)
        } else {
            showStatus("Opening Joker Study…")
            do { try start() }
            catch { showStatus("Joker Study could not start. Try reinstalling the app.", retry: true) }
        }
    }

    private func start() throws {
        try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        guard let resources = Bundle.main.resourceURL,
              let executable = Bundle.main.url(forAuxiliaryExecutable: "joker-server") else {
            throw CocoaError(.fileNoSuchFile)
        }
        let process = Process()
        let input = Pipe()
        let output = Pipe()
        let previousPort = UserDefaults.standard.integer(forKey: "ServerPort")
        session = UUID().uuidString + UUID().uuidString
        address = nil
        process.executableURL = executable
        process.currentDirectoryURL = support
        process.environment = [
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
            "JOKER_DESKTOP_SUPPORT": support.path,
            "JOKER_DESKTOP_RESOURCES": resources.path,
            "JOKER_DESKTOP_SESSION": session,
            "JOKER_DESKTOP_PORT": String(previousPort > 0 ? previousPort : 0),
        ]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { [weak self] ended in
            DispatchQueue.main.async {
                guard let self, !self.closing, self.worker === ended else { return }
                try? self.control?.close()
                self.address = nil
                self.showStatus("Joker Study stopped unexpectedly. Your files are still on this Mac.", retry: true)
            }
        }
        try process.run()
        worker = process
        control = input.fileHandleForWriting

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let handle = output.fileHandleForReading
            var line = Data()
            while let byte = try? handle.read(upToCount: 1), !byte.isEmpty, line.count < 128 {
                if byte.first == 10 { break }
                line.append(byte)
            }
            try? handle.close()
            guard let text = String(data: line, encoding: .utf8),
                  text.hasPrefix("JOKER_PORT="), let port = Int(text.dropFirst(11)),
                  let url = URL(string: "http://127.0.0.1:\(port)/") else { return }
            DispatchQueue.main.async {
                guard let self, !self.closing, self.worker === process, process.isRunning else { return }
                self.address = url
                UserDefaults.standard.set(port, forKey: "ServerPort")
                self.openWebView(url)
            }
        }
    }

    private func openWebView(_ url: URL) {
        let configuration = WKWebViewConfiguration()
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        webView = view
        window.contentView = view
        window.makeFirstResponder(view)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue(session, forHTTPHeaderField: "X-Joker-Desktop-Session")
        view.load(request)
    }

    private func isLocal(_ url: URL) -> Bool {
        url.scheme == "http" && url.host == "127.0.0.1" && url.port == address?.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if action.shouldPerformDownload {
            decisionHandler(.download)
        } else if isLocal(url) || (action.targetFrame?.isMainFrame == false && url.scheme == "about") {
            decisionHandler(.allow)
        } else {
            if action.navigationType == .linkActivated, ["https", "http", "mailto"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["https", "http", "mailto"].contains(url.scheme ?? ""), !isLocal(url) {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let headers = (response.response as? HTTPURLResponse)
        let attachment = headers?.value(forHTTPHeaderField: "Content-Disposition")?
            .lowercased().hasPrefix("attachment") == true
        decisionHandler(attachment || !response.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.url : nil)
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = !parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled {
            showStatus("The local Joker Study window could not open.", retry: true)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        showStatus("The Joker Study window closed unexpectedly.", retry: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        closing = true
        try? control?.close()
        guard let worker, worker.isRunning else { return .terminateNow }
        DispatchQueue.global().async {
            let deadline = Date().addingTimeInterval(8)
            while worker.isRunning && Date() < deadline { Thread.sleep(forTimeInterval: 0.05) }
            if worker.isRunning { worker.terminate() }
            DispatchQueue.main.async { sender.reply(toApplicationShouldTerminate: true) }
        }
        return .terminateLater
    }

    @objc private func openData() { NSWorkspace.shared.open(support) }
    @objc private func openBackups() { NSWorkspace.shared.open(support.appendingPathComponent("Backups")) }
    @objc private func openTheme() { NSWorkspace.shared.open(support.appendingPathComponent("Theme")) }

    private func makeMenu() {
        let menu = NSMenu()
        let app = NSMenu(title: "Joker Study")
        app.addItem(withTitle: "About Joker Study", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
                    keyEquivalent: "")
        app.addItem(.separator())
        for (title, action) in [("Open Data Folder", #selector(openData)),
                                ("Open Backups Folder", #selector(openBackups)),
                                ("Open Theme Folder", #selector(openTheme))] {
            let item = app.addItem(withTitle: title, action: action, keyEquivalent: "")
            item.target = self
        }
        app.addItem(.separator())
        app.addItem(withTitle: "Quit Joker Study", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let appItem = NSMenuItem()
        appItem.submenu = app
        menu.addItem(appItem)
        let edit = NSMenu(title: "Edit")
        for (title, action, key) in [
            ("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"),
            ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
            ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a"),
        ] {
            edit.addItem(withTitle: title, action: action, keyEquivalent: key)
        }
        let editItem = NSMenuItem()
        editItem.submenu = edit
        menu.addItem(editItem)
        NSApp.mainMenu = menu
    }
}

let application = NSApplication.shared
let delegate = JokerStudy()
application.delegate = delegate
application.setActivationPolicy(.regular)
application.run()
