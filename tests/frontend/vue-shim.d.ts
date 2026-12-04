// Lets tsc -p tests/tsconfig.json accept SFC imports; vue-tsc via `nuxt typecheck` checks the SFCs themselves.
declare module '~/*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent;
  export default component;
}
