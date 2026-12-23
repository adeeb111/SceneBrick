export declare const SCHEMA_VERSION = "1.0.0";
export declare const PROTOCOL_VERSION = "2025-11-25";
export declare const PermissionLevel: Readonly<{
    P0: "P0";
    P1: "P1";
    P2: "P2";
    P3: "P3";
    P4: "P4";
}>;
export declare const PERMISSION_ORDER: Readonly<{
    P0: 0;
    P1: 1;
    P2: 2;
    P3: 3;
    P4: 4;
}>;
export declare const DataClass: Readonly<{
    PUBLIC: "public";
    GENERAL: "general";
    PERSONAL: "personal";
    SENSITIVE: "sensitive";
    CONFIDENTIAL: "confidential";
}>;
export declare const DATA_CLASS_ORDER: Readonly<{
    public: 0;
    general: 1;
    personal: 2;
    sensitive: 3;
    confidential: 4;
}>;
export declare const CallerTrust: Readonly<{
    STANDARD_MCP: "standard_mcp";
    ENROLLED_OS_ISOLATED: "enrolled_os_isolated";
    MANAGED_ENTERPRISE: "managed_enterprise";
    EMBEDDED_LOCAL_ASK: "embedded_local_ask";
    EXTERNAL_ASK: "external_ask";
}>;
export declare const CallerOrigin: Readonly<{
    EXTERNAL_MCP: "external_mcp";
    EXTERNAL_ASK: "external_ask";
    EMBEDDED_LOCAL_ASK: "embedded_local_ask";
}>;
export declare const CapabilityVisibility: Readonly<{
    FEATURED: "featured";
    SEARCHABLE: "searchable";
    OFF: "off";
}>;
export declare const ApprovalMode: Readonly<{
    NONE: "none";
    YES_CARD: "yes_card";
    STRONG_SINGLE: "strong_single";
    STRONG_BATCH: "strong_batch";
}>;
export declare const JobState: Readonly<{
    PENDING_APPROVAL: "pending_approval";
    RUNNING: "running";
    COMPLETED: "completed";
    DENIED: "denied";
    EXPIRED: "expired";
    CANCELLED: "cancelled";
    FAILED: "failed";
    OUTCOME_UNKNOWN: "outcome_unknown";
}>;
export declare const WriteStage: Readonly<{
    NONE: "none";
    STAGED: "staged";
    COMMITTED: "committed";
    VERIFIED: "verified";
}>;
export declare const VerificationStatus: Readonly<{
    VERIFIED: "verified";
    UNVERIFIED: "unverified";
    VERIFICATION_FAILED: "verification_failed";
    VERIFICATION_UNAVAILABLE: "verification_unavailable";
}>;
export declare const ErrorCode: Readonly<{
    ACCESS_DISABLED: "ACCESS_DISABLED";
    CAPABILITY_UNAVAILABLE: "CAPABILITY_UNAVAILABLE";
    INVALID_MANIFEST: "INVALID_MANIFEST";
    INVALID_INPUT: "INVALID_INPUT";
    PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE";
    ORIGIN_MISSING: "ORIGIN_MISSING";
    DEPTH_EXCEEDED: "DEPTH_EXCEEDED";
    DEADLINE_EXCEEDED: "DEADLINE_EXCEEDED";
    SCOPE_DENIED: "SCOPE_DENIED";
    CONFIDENTIAL_PROHIBITED: "CONFIDENTIAL_PROHIBITED";
    PATH_OUTSIDE_ALLOWED_ROOT: "PATH_OUTSIDE_ALLOWED_ROOT";
    DESTINATION_DENIED: "DESTINATION_DENIED";
    STRONG_AUTH_UNAVAILABLE: "STRONG_AUTH_UNAVAILABLE";
    APPROVAL_REQUIRED: "APPROVAL_REQUIRED";
    APPROVAL_DENIED: "APPROVAL_DENIED";
    APPROVAL_EXPIRED: "APPROVAL_EXPIRED";
    APPROVAL_MISMATCH: "APPROVAL_MISMATCH";
    RATE_LIMITED: "RATE_LIMITED";
    CURSOR_STALE: "CURSOR_STALE";
    REVOKED: "REVOKED";
    JOB_NOT_FOUND: "JOB_NOT_FOUND";
    RETRY_MISMATCH: "RETRY_MISMATCH";
    VERIFICATION_FAILED: "VERIFICATION_FAILED";
    VERIFICATION_UNAVAILABLE: "VERIFICATION_UNAVAILABLE";
    JOURNAL_CORRUPTED: "JOURNAL_CORRUPTED";
    JOURNAL_UNAVAILABLE: "JOURNAL_UNAVAILABLE";
    DISCOVERY_UNTRUSTED: "DISCOVERY_UNTRUSTED";
    HOST_DISPOSED: "HOST_DISPOSED";
    HOST_ERROR: "HOST_ERROR";
}>;
export declare class AppDoorError extends Error {
    code: any;
    details: {};
    constructor(code: any, message: any, details?: {});
}
