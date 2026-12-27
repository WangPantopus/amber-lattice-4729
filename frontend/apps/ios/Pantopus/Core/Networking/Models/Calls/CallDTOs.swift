//
//  CallDTOs.swift
//  Pantopus
//
//  Voice calls between two people (`backend/routes/calls.js`), and what a
//  call's two devices say to each other over the socket (`call:signal`,
//  `backend/services/calls/signal.js`). The socket's frames carry the same
//  snake_case names as the API, so they are read with `.useDefaultKeys`.
//

import Foundation

public struct CallPersonDTO: Decodable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String
    public let photoURL: String?

    private enum CodingKeys: String, CodingKey {
        case id, name
        case photoURL = "photo_url"
    }

    public init(id: String, name: String, photoURL: String?) {
        self.id = id
        self.name = name
        self.photoURL = photoURL
    }
}

/// A call as this person sees it.
public struct VoiceCallDTO: Decodable, Sendable, Hashable, Identifiable {
    public enum State: String, Decodable, Sendable {
        case ringing, active, ended

        /// A call only moves forward: an older frame that arrives late changes nothing.
        var rank: Int {
            switch self {
            case .ringing: 0
            case .active: 1
            case .ended: 2
            }
        }
    }

    public let id: String
    public let roomId: String
    /// "incoming" or "outgoing".
    public let direction: String
    public let state: State
    /// Once ended: answered, missed, cancelled, declined, busy or failed.
    public let outcome: String?
    public let other: CallPersonDTO
    /// The device each side is on; the other devices of the same person are not on the call.
    public let callerEndpointId: String?
    public let calleeEndpointId: String?
    public let ringSecondsLeft: Int

    var isIncoming: Bool {
        direction == "incoming"
    }

    var myEndpointId: String? {
        isIncoming ? calleeEndpointId : callerEndpointId
    }

    private enum CodingKeys: String, CodingKey {
        case id, direction, state, outcome, other
        case roomId = "room_id"
        case callerEndpointId = "caller_endpoint_id"
        case calleeEndpointId = "callee_endpoint_id"
        case ringSecondsLeft = "ring_seconds_left"
    }
}

/// The relay the sound goes through, for one device on one call.
public struct CallRelayDTO: Decodable, Sendable, Hashable {
    public struct Server: Decodable, Sendable, Hashable {
        public let urls: [String]
        public let username: String?
        public let credential: String?
    }

    public let iceServers: [Server]
    /// "relay": never a direct connection, which would show each person the other's internet address.
    public let iceTransportPolicy: String

    private enum CodingKeys: String, CodingKey {
        case iceServers = "ice_servers"
        case iceTransportPolicy = "ice_transport_policy"
    }
}

public struct CallAvailabilityResponse: Decodable, Sendable, Hashable {
    public let canCall: Bool
    public let person: CallPersonDTO?

    private enum CodingKeys: String, CodingKey {
        case person
        case canCall = "can_call"
    }
}

public struct CallResponse: Decodable, Sendable, Hashable {
    public let call: VoiceCallDTO
}

public struct CallStartResponse: Decodable, Sendable, Hashable {
    /// "ringing", "busy" (they are on another call) or "theirs" (they are calling this person right now: answer that).
    public let result: String
    public let call: VoiceCallDTO
    public let relay: CallRelayDTO?

    private enum CodingKeys: String, CodingKey {
        case result, call
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        result = try container.decode(String.self, forKey: .result)
        call = try container.decode(VoiceCallDTO.self, forKey: .call)
        relay = try? CallRelayDTO(from: decoder)
    }
}

public struct CallAnswerResponse: Decodable, Sendable, Hashable {
    public let call: VoiceCallDTO
    public let relay: CallRelayDTO

    private enum CodingKeys: String, CodingKey {
        case call
    }

    public init(from decoder: any Decoder) throws {
        call = try decoder.container(keyedBy: CodingKeys.self).decode(VoiceCallDTO.self, forKey: .call)
        relay = try CallRelayDTO(from: decoder)
    }
}

/// `call:attach` and `call:live`: how a call stands, answered over the socket.
struct CallSocketReply: Decodable {
    let ok: Bool
    let call: VoiceCallDTO?
}

/// `call:incoming` and `call:state`.
struct CallFrame: Decodable {
    let call: VoiceCallDTO
}

/// `call:signal`: something the other device said, passed on by the server and kept nowhere.
struct CallSignalFrame: Decodable {
    let callId: String
    let data: CallSignal

    private enum CodingKeys: String, CodingKey {
        case data
        case callId = "call_id"
    }
}

/// "offer" and "answer" carry `sdp`, "ice" carries `candidates`; "restart" asks for a new offer; "ringing" says the other
/// person's device rings. `round` numbers the offers.
struct CallSignal: Decodable {
    struct Candidate: Decodable {
        let candidate: String
        let sdpMid: String?
        let sdpMLineIndex: Int32?
    }

    let kind: String
    let round: Int?
    let sdp: String?
    let candidates: [Candidate]?
}
