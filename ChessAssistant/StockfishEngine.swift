// ChessAssistant/StockfishEngine.swift
import Foundation
import WebKit

final class StockfishEngine: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    let webView: WKWebView
    private var isReady = false
    private var pendingCommands: [String] = []
    var onLine: ((String) -> Void)?
    var onReady: (() -> Void)?

    override init() {
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
        wv.alpha = 0.01
        wv.isUserInteractionEnabled = false
        self.webView = wv
        super.init()

        config.userContentController.add(self, name: "sfOut")
        wv.navigationDelegate = self

        if let url = Bundle.main.url(forResource: "stockfish_host", withExtension: "html") {
            wv.loadFileURL(url, allowingReadAccessTo: Bundle.main.bundleURL)
        }
    }

    func attach(to parentView: UIView) {
        if webView.superview == nil {
            parentView.addSubview(webView)
        }
    }

    func send(_ command: String) {
        DispatchQueue.main.async {
            guard self.isReady else {
                self.pendingCommands.append(command)
                return
            }
            self.evalSend(command)
        }
    }

    private func evalSend(_ command: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: [command]),
              let jsonArr = String(data: data, encoding: .utf8) else { return }
        let js = "window.__sfSend && window.__sfSend(\(jsonArr)[0]);"
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        isReady = true
        let queued = pendingCommands
        pendingCommands.removeAll()
        for cmd in queued {
            evalSend(cmd)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "sfOut", let line = message.body as? String else { return }
        if line == "uciok" {
            onReady?()
        }
        onLine?(line)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        isReady = false
        if let url = Bundle.main.url(forResource: "stockfish_host", withExtension: "html") {
            webView.loadFileURL(url, allowingReadAccessTo: Bundle.main.bundleURL)
        }
    }

    func shutdown() {
        // The config's userContentController retains this object, so dropping
        // the coordinator alone would leak the hidden web view for good.
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "sfOut")
        webView.stopLoading()
        webView.removeFromSuperview()
        onLine = nil
        onReady = nil
        isReady = false
    }
}
