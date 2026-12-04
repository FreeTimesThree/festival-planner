import boundaries from 'eslint-plugin-boundaries';

const LAYERS = ['inbound', 'service', 'entities', 'outbound'];

// Policy helper: files of one element type may import the given element types of the same module.
function sameModule(from, ...to) {
  return {
    from: { element: { types: from } },
    allow: { to: { element: { types: to, captured: { module: '{{ from.captured.module }}' } } } },
  };
}

/**
 * Module boundary rules (docs/ARCHITECTURE.md, "Structure of a module"), three rules:
 * 1. other modules only through their index.ts, 2. entities import no other layer,
 * 3. outbound imports neither inbound nor service. Everything else inside a module is allowed.
 * `root` is the folder that holds the modules and `tsconfig` the one with the path aliases
 * (#shared, #modules); the tests pass a fixture folder that mirrors `server/modules`.
 */
export function boundariesConfig(root = 'server/modules', tsconfig = './eslint.tsconfig.json') {
  return {
    files: [`${root}/**/*.ts`],
    plugins: { boundaries },
    settings: {
      // Resolves extensionless TypeScript imports and the path aliases to files, otherwise the target is unknown
      'import/resolver': { typescript: { alwaysTryTypes: true, project: tsconfig } },
      // Folder elements; the more specific layer folders must come before the module folder.
      'boundaries/elements': [
        ...LAYERS.map(layer => ({ type: layer, pattern: `${root}/*/${layer}`, capture: ['module'] })),
        // Everything else in a module (index.ts, files of flat modules)
        { type: 'module', pattern: `${root}/*`, capture: ['module'] },
      ],
      'boundaries/files': [
        { pattern: `${root}/*/index.ts`, category: 'module-index' },
      ],
    },
    rules: {
      'boundaries/dependencies': [2, {
        default: 'disallow',
        policies: [
          // The public entry point (index.ts) of any module may be imported from anywhere (rule 1)
          {
            from: { element: { types: ['module', ...LAYERS] } },
            allow: { to: { file: { categories: 'module-index' } } },
          },
          // Inside a module everything is allowed except what rules 2 and 3 forbid
          sameModule(['module', 'inbound', 'service'], 'module', 'inbound', 'service', 'entities', 'outbound'),
          sameModule(['outbound'], 'outbound', 'entities'),
          sameModule(['entities'], 'entities'),
        ],
      }],
    },
  };
}
