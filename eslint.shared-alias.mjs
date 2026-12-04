// Imports that reach into shared/ use the alias `#shared/*`, never a relative path. Between different
// subfolders of shared/ the same holds (siblings in one folder stay relative).
export function sharedAliasConfig(files = ['**/*.ts', '**/*.vue', '**/*.mjs'], sharedFiles = ['shared/**/*.ts']) {
  const message = 'Import from shared with the alias `#shared/...`, not a relative path.';
  return [
    {
      files,
      rules: {
        'no-restricted-imports': ['error', { patterns: [{ regex: '^(\\.\\./)+shared(/|$)', message }] }],
      },
    },
    {
      files: sharedFiles,
      rules: {
        'no-restricted-imports': ['error', { patterns: [{ regex: '^\\.\\./', message }] }],
      },
    },
  ];
}
