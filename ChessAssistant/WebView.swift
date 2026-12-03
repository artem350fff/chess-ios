// ChessAssistant/WebView.swift
import SwiftUI
import WebKit

struct WebView: UIViewRepresentable {
    let url: URL
    let reloadTrigger: Bool

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true

        let contentController = config.userContentController
        let scripts = ["stockfish", "cheat", "gui"]
        for name in scripts {
            if let path = Bundle.main.path(forResource: name, ofType: "js"),
               let source = try? String(contentsOfFile: path, encoding: .utf8) {
                let userScript = WKUserScript(
                    source: source,
                    injectionTime: .atDocumentEnd,
                    forMainFrameOnly: true
                )
                contentController.addUserScript(userScript)
            }
        }

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            uiView.reload()
        }
    }

    class Coordinator: NSObject, WKNavigationDelegate {
        var lastReloadTrigger = false
    }
}
