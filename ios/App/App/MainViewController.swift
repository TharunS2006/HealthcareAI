import UIKit
import Capacitor

/// Capacitor's web view controller, plus the app's own native plugins.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NalamPrintPlugin())
    }
}
