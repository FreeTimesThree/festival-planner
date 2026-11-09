import boundaries from 'eslint-plugin-boundaries'

const LAYERS = ['inbound', 'service', 'entities', 'outbound']

// Policy helper: files of one element type may import another element type of the same module.
function sameModule(from, ...to) {
  return {
    from: { element: { type: from } },
    allow: { to: { element: { types: to, captured: { module: '{{ from.captured.module }}' } } } },
  }
}

/**
 * Module boundary rules (docs/ARCHITECTURE.md, "Structure of a module").
 * `root` is the folder that holds the modules; the tests pass a fixture folder
 * that mirrors `server/modules` so the same rules run against example files.
 */
export function boundariesConfig(root = 'server/modules') {
  return {
    files: [`${root}/**/*.ts`],
    plugins: { boundaries },
    settings: {
      // Resolves extensionless TypeScript imports to files, otherwise the target is unknown
      'import/resolver': { typescript: { alwaysTryTypes: true } },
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
          // The public entry point (index.ts) of any module may be imported from anywhere
          {
            from: { element: { types: ['module', ...LAYERS] } },
            allow: { to: { file: { categories: 'module-index' } } },
          },
          // Layers inside a module: inbound -> service -> entities / outbound, outbound -> entities
          sameModule('module', 'inbound', 'module'),
          sameModule('inbound', 'inbound', 'service'),
          sameModule('service', 'service', 'entities', 'outbound'),
          sameModule('outbound', 'outbound', 'entities'),
          sameModule('entities', 'entities'),
        ],
      }],
    },
  }
}
