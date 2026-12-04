// The TypeScript `enum` keyword is forbidden: use `as const` objects with ObjectValues<T>.
export function enumConfig(files = ['**/*.ts']) {
  return {
    files,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration',
          message: 'Do not use enum. Use an `as const` object and `ObjectValues<T>` from shared/types.',
        },
      ],
    },
  };
}
