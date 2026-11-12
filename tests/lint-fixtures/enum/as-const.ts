export const COLOR = { RED: 'red' } as const
export type Color = (typeof COLOR)[keyof typeof COLOR]
