/** Login mail cap that never triggers, for tests that are not about the global cap. */
export const noLoginMailCap = { perHour: Number.MAX_SAFE_INTEGER, countSince: async () => 0 }
