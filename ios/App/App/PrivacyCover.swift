import UIKit

/// Covers the app with a plain NalamMesh screen while it is inactive (the app
/// switcher's snapshot, Control Centre, a call) and while the screen is being
/// recorded or mirrored to another display — the iOS counterpart of Android's
/// FLAG_SECURE (MainActivity.java). iOS gives apps no way to block a
/// screenshot; it can only hide the screen from recordings and mirroring.
final class PrivacyCover {
    private weak var window: UIWindow?
    private var inactive = false
    private var captured = false
    private var cover: UIView?
    private var observer: NSObjectProtocol?

    // registerForTraitChanges is a Swift UIKit API isolated to the main actor.
    // SceneDelegate calls this from scene(_:willConnectTo:options:), which UIKit
    // runs on the main thread, as it does every other method here.
    @MainActor
    func attach(to window: UIWindow) {
        self.window = window
        if #available(iOS 17.0, *) {
            window.registerForTraitChanges([UITraitSceneCaptureState.self]) { [weak self] (changed: UIWindow, _: UITraitCollection) in
                self?.setCaptured(changed.traitCollection.sceneCaptureState == .active)
            }
            setCaptured(window.traitCollection.sceneCaptureState == .active)
        } else {
            observer = NotificationCenter.default.addObserver(forName: UIScreen.capturedDidChangeNotification, object: nil, queue: .main) { [weak self, weak window] _ in
                self?.setCaptured(window?.windowScene?.screen.isCaptured ?? false)
            }
            setCaptured(window.windowScene?.screen.isCaptured ?? false)
        }
    }

    deinit {
        if let observer {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    func setInactive(_ value: Bool) {
        inactive = value
        update()
    }

    private func setCaptured(_ value: Bool) {
        captured = value
        update()
    }

    private func update() {
        guard let window else { return }
        if inactive || captured {
            if cover == nil {
                let view = Self.makeCover(frame: window.bounds)
                window.addSubview(view)
                cover = view
            }
            if let cover {
                window.bringSubviewToFront(cover)
            }
        } else {
            cover?.removeFromSuperview()
            cover = nil
        }
    }

    private static func makeCover(frame: CGRect) -> UIView {
        let view = UIView(frame: frame)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = UIColor(red: 6 / 255, green: 87 / 255, blue: 68 / 255, alpha: 1)
        view.accessibilityViewIsModal = true

        let title = UILabel()
        title.text = "NalamMesh"
        title.textColor = .white
        title.font = .systemFont(ofSize: 28, weight: .bold)

        let lock = UIImageView(image: UIImage(systemName: "lock.fill"))
        lock.tintColor = .white
        lock.contentMode = .scaleAspectFit

        let stack = UIStackView(arrangedSubviews: [lock, title])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            lock.widthAnchor.constraint(equalToConstant: 40),
            lock.heightAnchor.constraint(equalToConstant: 40),
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
        return view
    }
}
