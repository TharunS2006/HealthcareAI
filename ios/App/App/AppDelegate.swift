import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        excludeWebDataFromBackup()
        return true
    }

    /// The web view's storage (IndexedDB, localStorage) holds identified patient
    /// records and staff PIN hashes. Like the Android app (allowBackup="false",
    /// data_extraction_rules.xml), none of it goes into an iCloud or computer
    /// backup, where it would outlive the device and its passcode: a replacement
    /// device gets its records from the relay and the district service.
    private func excludeWebDataFromBackup() {
        let fileManager = FileManager.default
        guard let library = fileManager.urls(for: .libraryDirectory, in: .userDomainMask).first else { return }
        for folder in ["WebKit", "Cookies"] {
            var url = library.appendingPathComponent(folder, isDirectory: true)
            do {
                try fileManager.createDirectory(at: url, withIntermediateDirectories: true)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try url.setResourceValues(values)
            } catch {
                CAPLog.print("⚡️ Could not exclude \(folder) from backup: \(error.localizedDescription)")
            }
        }
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
