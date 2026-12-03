const NON_PHRASING_PARENT_TAGS = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'colgroup',
  'ul',
  'ol',
  'dl',
  'select',
  'optgroup',
  'datalist',
  'picture',
  'svg',
  'math',
]);

const SKIP_SUBTREE_TAGS = new Set([
  'code',
  'pre',
  'svg',
  'math',
  'script',
  'style',
  'colgroup',
]);

export function rehypeStreamHighlight(options: { isTyping?: boolean } = {}) {
  return (tree: any) => {
    let charsLeft = 80;

    const processRightToLeft = (node: any, parentTagName = '') => {
      if (!node) return;

      if (node.type === 'text') {
        const text = typeof node.value === 'string' ? node.value : '';
        // Never wrap whitespace-only nodes (e.g. newlines between table rows/cells)
        // or direct text children of structural tags (table/tbody/tr/ul/ol) in <span>
        if (!text || !/\S/.test(text) || NON_PHRASING_PARENT_TAGS.has(parentTagName)) {
          return;
        }

        if (text.length <= charsLeft) {
          node.type = 'element';
          node.tagName = 'span';
          node.properties = { className: [options.isTyping ? 'streaming-highlight' : 'finished-highlight'] };
          node.children = [{ type: 'text', value: text }];
          charsLeft -= text.length;
        } else {
          const splitIndex = text.length - charsLeft;
          const leftText = text.slice(0, splitIndex);
          const rightText = text.slice(splitIndex);

          const leftNode = {
            type: 'text',
            value: leftText,
          };
          const rightNode = {
            type: 'element',
            tagName: 'span',
            properties: { className: [options.isTyping ? 'streaming-highlight' : 'finished-highlight'] },
            children: [{ type: 'text', value: rightText }],
          };

          node.type = 'element';
          node.tagName = 'span';
          node.properties = { className: ['streaming-text-wrapper'] };
          node.children = [leftNode, rightNode];

          charsLeft = 0;
        }
      } else if (Array.isArray(node.children)) {
        const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
        if (tag && (SKIP_SUBTREE_TAGS.has(tag) || tag.startsWith('adi-'))) return;

        const classes = Array.isArray(node.properties?.className) ? node.properties.className : [];
        if (classes.includes('katex')) return;

        for (let i = node.children.length - 1; i >= 0; i--) {
          processRightToLeft(node.children[i], tag || parentTagName);
          if (charsLeft <= 0) break;
        }
      }
    };

    processRightToLeft(tree, '');
  };
}
