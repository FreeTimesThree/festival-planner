// The browser code (`app/`) must not import values from `#shared/schemas`: the Zod build behind it puts
// `http://[${e}]` and json-schema.org URLs into the bundle, which `pnpm check:build` rejects. Mirror the rules
// instead (see `app/utils/name-form.ts`) and compare them with the schema in a test. Type imports are fine.
// This replaces the `no-restricted-imports` entry of the shared alias config for these files, so the alias
// pattern is repeated here.
export function clientBundleConfig(files = ['app/**/*.{ts,vue}']) {
  return {
    files,
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { regex: '^(\\.\\./)+shared(/|$)', message: 'Import from shared with the alias `#shared/...`, not a relative path.' },
          {
            regex: '^#shared/schemas(/|$)', // `group` patterns are gitignore-style, where a leading `#` starts a comment
            allowTypeImports: true,
            message: 'Do not import values from #shared/schemas in app/: its Zod build breaks `pnpm check:build`. Mirror the rules (see app/utils/name-form.ts) and test them against the schema.',
          },
        ],
      }],
    },
  };
}
