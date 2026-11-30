// tweb (`worker`, see UPSTREAM.md): the glue's `parse` host call in a worker, which has no DOMParser. parse5 runs in
// the worker's own engine instead of inside QuickJS, where it took 35–60 ms of a widget's first task. The tree is
// what the shim builds from parse5 itself (sandbox/dom.ts `build`, `setAttrs`), in html-tree.ts's format.

import { parse, parseFragment } from 'parse5';
import { MAX_HTML, treeOf, type TreeItem, type TreeNode } from './html-tree';

const SVG_NS = 'http://www.w3.org/2000/svg';
const HTML_NS = 'http://www.w3.org/1999/xhtml';

function attrsOf(attrs: { name: string; value: string; prefix?: string }[] | undefined): string[] {
  const out: string[] = [];
  for (const a of attrs ?? []) out.push(a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value);
  return out;
}

function itemOf(c: any): TreeItem<any> {
  if (c.nodeName === '#text') return c.value;
  if (c.nodeName === '#comment') return [0, c.data];
  if (!c.tagName) return null;
  return [c.tagName, c.namespaceURI === SVG_NS ? 1 : 0, attrsOf(c.attrs), c.tagName === 'template' && c.content ? c.content : c];
}

/** tweb: a loop, not a recursion (html-tree.ts `treeOf`); null past MAX_TREE_DEPTH. */
function childrenOf(node: any): TreeNode[] | null {
  return treeOf(node, (n: any) => n.childNodes ?? [], itemOf);
}

/** html-tree.ts `parseHtmlTree`, with parse5: `{html}` a document, `{html, context, svg}` a fragment; '' leaves it to the shim. */
export function parseHtmlTreeParse5(arg: string): string {
  let req: { html?: unknown; context?: unknown; svg?: unknown };
  try { req = JSON.parse(arg); } catch { return ''; }
  if (typeof req?.html !== 'string' || req.html.length > MAX_HTML) return '';
  if (typeof req.context === 'string') {
    const context = { nodeName: req.context, tagName: req.context, attrs: [], namespaceURI: req.svg === true ? SVG_NS : HTML_NS, childNodes: [], parentNode: null };
    const tree = childrenOf((parseFragment as (ctx: unknown, html: string) => any)(context, req.html));
    return tree ? JSON.stringify(tree) : '';
  }
  const root = (parse(req.html) as any).childNodes.find((n: any) => n.tagName === 'html');
  const head = root?.childNodes.find((n: any) => n.tagName === 'head');
  const body = root?.childNodes.find((n: any) => n.tagName === 'body');
  // a <frameset> document: left to the shim
  if (!head || !body) return '';
  const headTree = childrenOf(head), bodyTree = childrenOf(body);
  // tweb: nested past MAX_TREE_DEPTH: left to the shim, which the validator's depth cap stops
  if (!headTree || !bodyTree) return '';
  return JSON.stringify([attrsOf(root.attrs), attrsOf(head.attrs), headTree, attrsOf(body.attrs), bodyTree]);
}
