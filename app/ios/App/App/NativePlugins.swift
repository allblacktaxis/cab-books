// Cab Books iPhone app – native pieces (Matt, 13 Dec 2026).
// AppleSubscriptionPlugin is copied from Taxi Knowledge: the iPhone app sells the Cab Books subscription
// through Apple (StoreKit 2), never Stripe. The product ID is CabBooksSubscriptionProductID in Info.plist.
// The web app (mobile-runtime.js + index.html) sends Apple's signed transaction to
// netlify/functions/billing.mjs, which checks it against Apple's root certificate.
// check-ios-subscription.js fails if any of this goes missing. Don't remove it.
import Capacitor
import Foundation
import StoreKit
import UIKit
import WebKit

@available(iOS 15.0, *)
private final class AppReceiptRefresh: NSObject, SKRequestDelegate {
    private var continuation: CheckedContinuation<Void, Error>?
    private lazy var request: SKReceiptRefreshRequest = {
        let request = SKReceiptRefreshRequest()
        request.delegate = self
        return request
    }()

    func run() async throws {
        try await withCheckedThrowingContinuation { continuation in
            self.continuation = continuation
            request.start()
        }
    }

    func requestDidFinish(_ request: SKRequest) {
        continuation?.resume()
        continuation = nil
    }

    func request(_ request: SKRequest, didFailWithError error: Error) {
        continuation?.resume(throwing: error)
        continuation = nil
    }
}


@objc(CabBooksBridgeViewController)
class CabBooksBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        if #available(iOS 15.0, *) {
            bridge?.registerPluginInstance(AppleSubscriptionPlugin())
        }
    }

    /// cabbooks://account?billing=… links are passed to the web app as a "nativeAppUrlOpen" event.
    func dispatchAppUrl(_ url: URL) {
        guard let data = try? JSONSerialization.data(withJSONObject: url.absoluteString, options: .fragmentsAllowed),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        DispatchQueue.main.async {
            let script = "window.dispatchEvent(new CustomEvent('nativeAppUrlOpen',{detail:{url:\(json)}}));"
            self.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
    }
}

@available(iOS 15.0, *)
@objc(AppleSubscriptionPlugin)
public class AppleSubscriptionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppleSubscriptionPlugin"
    public let jsName = "AppleSubscription"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getProduct", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getReceipt", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkEntitlement", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "purchase", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "restore", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finish", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "manage", returnType: CAPPluginReturnPromise)
    ]
    private var transactionUpdatesTask: Task<Void, Never>?

    private var productID: String? {
        Bundle.main.object(forInfoDictionaryKey: "CabBooksSubscriptionProductID") as? String
    }

    private func loadProduct() async throws -> Product {
        guard let productID, !productID.isEmpty else {
            throw SubscriptionError.configuration
        }
        guard let product = try await Product.products(for: [productID]).first,
              product.type == .autoRenewable else {
            throw SubscriptionError.productUnavailable
        }
        return product
    }

    private func receiptData() throws -> String {
        guard let receiptURL = Bundle.main.appStoreReceiptURL,
              let data = try? Data(contentsOf: receiptURL),
              !data.isEmpty else {
            throw SubscriptionError.receiptUnavailable
        }
        return data.base64EncodedString()
    }

    private func receiptDataWaitingForStoreKit() async throws -> String {
        for attempt in 0..<20 {
            if let receipt = try? receiptData() {
                return receipt
            }
            if attempt < 19 {
                try await Task.sleep(nanoseconds: 250_000_000)
            }
        }

        let refresh = AppReceiptRefresh()
        do {
            try await refresh.run()
            return try receiptData()
        } catch {
            throw SubscriptionError.receiptRefreshFailed(error.localizedDescription)
        }
    }

    /// The receipt stored on the device, if there is one. Never asks Apple for a
    /// new one (that can prompt for the Apple ID password).
    private func storedReceipt() -> String? {
        try? receiptData()
    }

    /// What the web app sends to the server for an active subscription. The
    /// signed transaction is Apple's proof of purchase (checked by the server
    /// without the deprecated receipt service); the receipt is kept for older
    /// server code and renewal checks.
    private func subscriptionData(
        _ result: VerificationResult<Transaction>,
        _ transaction: Transaction
    ) -> [String: Any] {
        var data: [String: Any] = [
            "active": true,
            "transactionId": String(transaction.id),
            "originalTransactionId": String(transaction.originalID),
            "signedTransaction": result.jwsRepresentation
        ]
        if let receipt = storedReceipt() {
            data["receipt"] = receipt
        }
        return data
    }

    public override func load() {
        transactionUpdatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self,
                      case .verified(let transaction) = result,
                      transaction.productID == self.productID,
                      transaction.revocationDate == nil,
                      (transaction.expirationDate ?? .distantFuture) > Date() else {
                    continue
                }
                self.notifyListeners(
                    "transactionUpdated",
                    data: self.subscriptionData(result, transaction),
                    retainUntilConsumed: true
                )
            }
        }
    }

    deinit {
        transactionUpdatesTask?.cancel()
    }

    @objc func getProduct(_ call: CAPPluginCall) {
        Task {
            do {
                let product = try await loadProduct()
                call.resolve([
                    "productId": product.id,
                    "name": product.displayName,
                    "description": product.description,
                    "price": product.displayPrice
                ])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func purchase(_ call: CAPPluginCall) {
        Task {
            do {
                let product = try await loadProduct()
                let result = try await product.purchase()
                switch result {
                case .success(let verification):
                    let transaction = try verified(verification)
                    call.resolve(subscriptionData(verification, transaction))
                case .pending:
                    call.reject("The purchase is pending approval.")
                case .userCancelled:
                    call.reject("The purchase was cancelled.", "PURCHASE_CANCELLED")
                @unknown default:
                    call.reject("The purchase could not be completed.")
                }
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func getReceipt(_ call: CAPPluginCall) {
        Task {
            do {
                call.resolve(["receipt": try await receiptDataWaitingForStoreKit()])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func checkEntitlement(_ call: CAPPluginCall) {
        Task {
            do {
                guard let productID else {
                    throw SubscriptionError.configuration
                }
                for await result in Transaction.currentEntitlements {
                    guard case .verified(let transaction) = result,
                          transaction.productID == productID,
                          transaction.revocationDate == nil,
                          (transaction.expirationDate ?? .distantFuture) > Date() else {
                        continue
                    }
                    call.resolve(subscriptionData(result, transaction))
                    return
                }
                call.resolve(["active": false])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func restore(_ call: CAPPluginCall) {
        Task {
            do {
                try await AppStore.sync()
                guard let productID else {
                    throw SubscriptionError.configuration
                }
                for await result in Transaction.currentEntitlements {
                    guard case .verified(let transaction) = result,
                          transaction.productID == productID,
                          transaction.revocationDate == nil,
                          (transaction.expirationDate ?? .distantFuture) > Date() else {
                        continue
                    }
                    call.resolve(subscriptionData(result, transaction))
                    return
                }
                call.resolve(["active": false])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    @objc func finish(_ call: CAPPluginCall) {
        Task {
            let requestedID = call.getString("transactionId")
            var finished = 0
            for await result in Transaction.unfinished {
                guard case .verified(let transaction) = result,
                      transaction.productID == productID,
                      requestedID == nil || requestedID == String(transaction.id) else {
                    continue
                }
                await transaction.finish()
                finished += 1
            }
            call.resolve(["finished": finished])
        }
    }

    @objc func manage(_ call: CAPPluginCall) {
        Task { @MainActor in
            do {
                guard let scene = UIApplication.shared.connectedScenes
                    .compactMap({ $0 as? UIWindowScene })
                    .first(where: { $0.activationState == .foregroundActive }) else {
                    throw SubscriptionError.windowUnavailable
                }
                try await AppStore.showManageSubscriptions(in: scene)
                call.resolve()
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    private func verified<T>(_ result: VerificationResult<T>) throws -> T {
        switch result {
        case .verified(let value): return value
        case .unverified: throw SubscriptionError.unverifiedTransaction
        }
    }

    private enum SubscriptionError: LocalizedError {
        case configuration, productUnavailable, receiptUnavailable, receiptRefreshFailed(String), unverifiedTransaction, windowUnavailable

        var errorDescription: String? {
            switch self {
            case .configuration: return "The App Store subscription product is not configured."
            case .productUnavailable: return "The subscription is currently unavailable from the App Store."
            case .receiptUnavailable: return "The App Store receipt is unavailable. Try Restore Purchases."
            case .receiptRefreshFailed(let detail):
                return "The App Store receipt could not be refreshed. Make sure the Sandbox Apple Account is signed in, then try Restore Purchases. (\(detail))"
            case .unverifiedTransaction: return "The App Store could not verify this purchase."
            case .windowUnavailable: return "Subscription management is currently unavailable."
            }
        }
    }
}
