// ChessAssistant/StockfishEngine.swift
import Foundation
import WebKit

final class StockfishEngine: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    private var webView: WKWebView!
    private var isReady = false
    private var pendingCommands: [String] = []
    var onLine: ((String) -> Void)?

    override init() {
        super.init()
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "sfOut")
        let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
        wv.navigationDelegate = self
        self.webView = wv

        if let url = Bundle.main.url(forResource: "stockfish_host", withExtension: "html"),
           let html = try? String(contentsOf: url, encoding: .utf8) {
            wv.loadHTMLString(html, baseURL: Bundle.main.bundleURL)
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
        onLine?(line)
    }
}
