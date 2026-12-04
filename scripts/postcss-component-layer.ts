// postcss is not a direct dependency (it comes with Vite through Nuxt), so its types are not resolvable here; these are the parts we use.
interface Node { type: string, name?: string, before: (node: unknown) => void }
interface AtRuleLike extends Node { append: (node: Node) => void }
interface PluginApi { AtRule: new (props: { name: string, params: string }) => AtRuleLike }
interface Root { nodes: Node[], source?: { input: { file?: string, from?: string } } }

// Single source of the layer order. Keep in sync with the layer order statement in app/assets/css/main.css.
export const LAYER_ORDER = '@layer reset, base, components, utilities;';

const ORDER_PARAMS = LAYER_ORDER.slice('@layer '.length, -1);
const STAYS_OUTSIDE = new Set(['import', 'charset', 'layer']);
// Source id of a <style> block of a Vue SFC, e.g. /app/Foo.vue?vue&type=style&index=0&scoped=abc&lang.css
const isVueStyleBlock = (from: string | undefined) => !!from && /\.vue\b/.test(from) && /[?&]type=style\b/.test(from);

// Wraps the CSS of Vue <style> blocks (also scoped) into `@layer components`. Plain .css files are never touched.
export default function componentLayer() {
  return {
    postcssPlugin: 'postcss-component-layer',
    Once(root: Root, { AtRule }: PluginApi) {
      if (!isVueStyleBlock(root.source?.input.file ?? root.source?.input.from)) {
        return;
      }
      // A second run finds only @layer blocks (kept as they are) and wraps nothing
      const wrap = root.nodes.filter(n => n.type !== 'comment' && !(n.type === 'atrule' && STAYS_OUTSIDE.has(n.name!.toLowerCase())));
      if (!wrap.length) {
        return;
      }
      const layer = new AtRule({ name: 'layer', params: 'components' });
      wrap[0]!.before(layer);
      for (const n of wrap) {
        layer.append(n);
      }
      // After @charset/@import (they must stay first), in front of the wrapped block
      layer.before(new AtRule({ name: 'layer', params: ORDER_PARAMS }));
    },
  };
}
componentLayer.postcss = true;
