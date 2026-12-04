declare module 'nuxt/app' {
  /** `definePageMeta({ public: true })` marks a page that needs no session; `/login` is the only one. */
  interface PageMeta {
    public?: boolean
  }
}

export {};
