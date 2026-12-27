//
//  AuthManager+HoldProof.swift
//  Pantopus
//
//  The proof before Pantopus may hold somebody's card by itself (`docs/product/deal-agent/13-spending-rules.md`, section 5): a face, a
//  finger, or signing in again, each time anew. The phone's passcode isn't enough, so a key that also takes the passcode isn't used.
//

import Foundation
import LocalAuthentication

/// Good for one yes.
struct HoldProof {
    let token: String
    /// `face` or `fingerprint`; nil after they signed in again.
    let verifiedBy: String?
}

enum HoldProofError: Error {
    /// This phone knows no face or finger of theirs, and their account has no password.
    case nothingToProveWith
}

extension AuthManager {
    func proveForHold() async throws -> HoldProof {
        if let known = biometricsForHold {
            do {
                return try await HoldProof(token: stepUpWithDeviceKey(purpose: .allowItemHold), verifiedBy: known)
            } catch StepUpKeyError.cancelled {
                throw StepUpError.cancelled
            } catch StepUpError.network {
                throw StepUpError.network
            } catch {
                // The key is of no use any more, or the server doesn't take it here: they sign in again.
                logger.info("Hold proof: falling back to password")
            }
        }
        guard await hasPasswordForHold() else { throw HoldProofError.nothingToProveWith }
        return try await HoldProof(token: stepUp(purpose: .allowItemHold, methods: [StepUpMethod.password.rawValue]), verifiedBy: nil)
    }

    /// How this phone knows them, where the key answers to nothing else.
    private var biometricsForHold: String? {
        guard canStepUpWithDeviceKey, (try? StepUpKey.publicInfo(in: store))?.policy == .biometryCurrentSet else { return nil }
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        return switch context.biometryType {
        case .faceID: "face"
        case .touchID: "fingerprint"
        default: nil
        }
    }

    /// Whoever signs in with Apple or Google may have none. Unread, it is asked for, and the server says the rest.
    private func hasPasswordForHold() async -> Bool {
        let methods: AuthMethodsResponse? = try? await apiClient.request(AuthMethodsEndpoints.methods)
        return methods?.hasPassword != false
    }
}
