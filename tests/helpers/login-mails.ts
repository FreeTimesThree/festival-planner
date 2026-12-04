/** Login mail cap that never triggers, for tests that are not about the global cap. */
export const noLoginMailCap = { countSince: async () => 0 };
