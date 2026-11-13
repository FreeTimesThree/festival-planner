// Public entry point of the identity module: other modules import only from here.
export * from './inbound/request-code'
export * from './inbound/sessions'
export * from './inbound/support'
export { ROLE, hasRole, createRateLimiter } from './entities'
export type { Role } from './entities'
export { IDENTITY_LIMITS } from './config'
export type { IdentityLimits } from './config'
