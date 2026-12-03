// ChessAssistant/WebView.swift
import SwiftUI
import WebKit

struct WebView: UIViewRepresentable {
    let url: URL
    @Binding var isLoading: Bool
    @Binding var progress: Double
    @Binding var errorText: String?
    let reloadTrigger: Int
    let menuTrigger: Int

    func makeCoordinator() -> Coordinator {
        Coordinator(isLoading: $isLoading, progress: $progress, errorText: $errorText)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let contentController = config.userContentController
        contentController.add(context.coordinator, name: "sfIn")

        for name in ["cheat", "gui"] {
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

        let bridgeJS = """
        (function() {
            function attach() {
                if (window.__ca && typeof window.__ca.attachEngine === 'function') {
                    window.__ca.attachEngine(function(cmd) {
                        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.sfIn) {
                            window.webkit.messageHandlers.sfIn.postMessage(String(cmd));
                        }
                    });
                    return true;
                }
                return false;
            }
            if (!attach()) {
                var t = setInterval(function() {
                    if (attach()) clearInterval(t);
                }, 200);
            }
        })();
        """
        contentController.addUserScript(WKUserScript(
            source: bridgeJS,
            injectionTime: .atDocumentEnd,
            forMainFrameOnly: true
        ))

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.customUserAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
        webView.navigationDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        context.coordinator.bindWebView(webView)
        var req = URLRequest(url: url)
        req.timeoutInterval = 20
        webView.load(req)
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        if context.coordinator.lastReloadTrigger != reloadTrigger {
            context.coordinator.lastReloadTrigger = reloadTrigger
            var req = URLRequest(url: url)
            req.timeoutInterval = 20
            uiView.load(req)
        }
        if context.coordinator.lastMenuTrigger != menuTrigger {
            context.coordinator.lastMenuTrigger = menuTrigger
            let js = """
            (function(){
                if (!window.__caGui) return;
                var st = window.__caGui.state && window.__caGui.state();
                if (st && st.visible) { window.__caGui.close(); }
                else { window.__caGui.open(); }
            })();
            """
            uiView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        @Binding var isLoading: Bool
        @Binding var progress: Double
        @Binding var errorText: String?
        var lastReloadTrigger = 0
        var lastMenuTrigger = 0
        private weak var mainWebView: WKWebView?
        private var progressObs: NSKeyValueObservation?
        private let engine = StockfishEngine()

        init(isLoading: Binding<Bool>, progress: Binding<Double>, errorText: Binding<String?>) {
            _isLoading = isLoading
            _progress = progress
            _errorText = errorText
            super.init()
            engine.onLine = { [weak self] line in
                DispatchQueue.main.async {
                    guard let wv = self?.mainWebView,
                          let data = try? JSONSerialization.data(withJSONObject: [line]),
                          let jsonArr = String(data: data, encoding: .utf8) else { return }
                    wv.evaluateJavaScript("window.__ca && window.__ca.onEngineLine(\(jsonArr)[0]);", completionHandler: nil)
                }
            }
        }

        func bindWebView(_ webView: WKWebView) {
            self.mainWebView = webView
            self.progressObs = webView.observe(\.estimatedProgress, options: [.new]) { [weak self] wv, _ in
                DispatchQueue.main.async {
                    self?.progress = wv.estimatedProgress
                }
            }
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "sfIn", let cmd = message.body as? String else { return }
            engine.send(cmd)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if let url = navigationAction.request.url, url.scheme == "ca" {
                if url.host == "cfg",
                   let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems {
                    let intKeys: Set<String> = ["accuracy", "rating", "autoMode"]
                    let boolKeys: Set<String> = ["accuracyOn", "multi", "arrows", "auto", "timing", "focusPause", "weakMoves", "proctorGuard"]
                    var dict: [String: Any] = [:]
                    for item in items {
                        let val = item.value ?? ""
                        if intKeys.contains(item.name), let n = Int(val) {
                            dict[item.name] = n
                        } else if boolKeys.contains(item.name) {
                            dict[item.name] = (val == "1" || val == "true")
                        } else {
                            dict[item.name] = val
                        }
                    }
                    if let data = try? JSONSerialization.data(withJSONObject: dict),
                       let json = String(data: data, encoding: .utf8) {
                        webView.evaluateJavaScript("window.__ca && window.__ca.setConfig(\(json));", completionHandler: nil)
                    }
                }
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.isLoading = true
                self.errorText = nil
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            DispatchQueue.main.async {
                self.isLoading = false
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            DispatchQueue.main.async {
                self.isLoading = false
                self.errorText = error.localizedDescription
            }
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            DispatchQueue.main.async {
                self.isLoading = false
                self.errorText = error.localizedDescription
            }
        }
    }
}
