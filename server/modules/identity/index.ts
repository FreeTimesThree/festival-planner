// Public entry point of the identity module: other modules import only from here.
export * from './inbound/request-code';
export * from './inbound/sessions';
export * from './inbound/support';
export { ROLE, hasRole, createRateLimiter, createAbuseSignals, formatSignalsSummary, ABUSE_SIGNAL } from './entities';
export type { Role, AbuseSignal, AbuseSignals } from './entities';
export { IDENTITY_LIMITS, ABUSE_THRESHOLDS } from './config';
export type { IdentityLimits } from './config';
export { ensurePeople } from './outbound/people';
