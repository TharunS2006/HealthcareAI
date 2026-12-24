import UIKit
import WebKit
import Capacitor

/// Printing from the app (lib/native/print.ts). WKWebView ignores
/// window.print(), so a page that prints — the patient wristband — hands its
/// printable HTML here instead: it is laid out in a web view of its own, with
/// JavaScript off and a store that keeps nothing on disk, and passed to the
/// system print sheet (AirPrint; the sheet's share button also saves it as a
/// PDF). The document's own Content Security Policy (lib/native/print.ts)
/// stops it loading anything from the network.
@objc(NalamPrintPlugin)
public class NalamPrintPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {
    public let identifier = "NalamPrintPlugin"
    public let jsName = "NalamPrint"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "printHtml", returnType: CAPPluginReturnPromise)
    ]

    private var printView: WKWebView?
    private var pendingCall: CAPPluginCall?
    private var jobName = "NalamMesh"

    @objc func printHtml(_ call: CAPPluginCall) {
        guard let html = call.getString("html"), !html.isEmpty else {
            call.reject("Nothing to print")
            return
        }
        let name = call.getString("jobName") ?? "NalamMesh"

        DispatchQueue.main.async {
            guard UIPrintInteractionController.isPrintingAvailable else {
                call.reject("Printing is not available on this device")
                return
            }
            guard let host = self.bridge?.viewController?.view else {
                call.reject("The app is not ready to print")
                return
            }
            self.finish(rejecting: "Another printout was started")

            let configuration = WKWebViewConfiguration()
            configuration.defaultWebpagePreferences.allowsContentJavaScript = false
            // No cookies, cache or storage of its own, and nothing shared with the app's web view.
            configuration.websiteDataStore = .nonPersistent()
            // Laid out off screen: a web view outside the window hierarchy prints blank pages.
            let view = WKWebView(frame: CGRect(x: -10_000, y: 0, width: 612, height: 792), configuration: configuration)
            view.isUserInteractionEnabled = false
            view.accessibilityElementsHidden = true
            view.navigationDelegate = self
            host.addSubview(view)

            self.printView = view
            self.pendingCall = call
            self.jobName = name
            view.loadHTMLString(html, baseURL: nil)
        }
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Only the document handed in; a printout follows no links.
        decisionHandler(navigationAction.navigationType == .other ? .allow : .cancel)
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === printView, let call = pendingCall else { return }
        pendingCall = nil

        let info = UIPrintInfo(dictionary: nil)
        info.jobName = jobName
        info.outputType = .general

        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printFormatter = webView.viewPrintFormatter()

        let done: UIPrintInteractionController.CompletionHandler = { [weak self] _, completed, error in
            self?.removePrintView()
            if let error {
                call.reject(error.localizedDescription)
            } else {
                call.resolve(["completed": completed])
            }
        }

        if UIDevice.current.userInterfaceIdiom == .pad, let host = bridge?.viewController?.view {
            let anchor = CGRect(x: host.bounds.midX, y: host.bounds.midY, width: 1, height: 1)
            _ = controller.present(from: anchor, in: host, animated: true, completionHandler: done)
        } else {
            _ = controller.present(animated: true, completionHandler: done)
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard webView === printView else { return }
        finish(rejecting: error.localizedDescription)
    }

    public func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard webView === printView else { return }
        finish(rejecting: error.localizedDescription)
    }

    private func finish(rejecting message: String) {
        pendingCall?.reject(message)
        pendingCall = nil
        removePrintView()
    }

    private func removePrintView() {
        printView?.navigationDelegate = nil
        printView?.removeFromSuperview()
        printView = nil
    }
}
