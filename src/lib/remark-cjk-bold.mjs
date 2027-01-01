/**
 * 日本語Markdownで「**「言葉」**」のようにカギカッコ隣接で太字が効きにくい
 * CommonMarkの仕様を補助する軽量Remarkプラグイン。
 */
export function remarkCjkBold() {
  return (tree) => {
    walk(tree);
  };
}

function walk(node) {
  if (!node || !Array.isArray(node.children)) return;
  if (node.type === 'code' || node.type === 'inlineCode') return;

  const nextChildren = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('**')) {
      const parts = splitBoldText(child.value);
      nextChildren.push(...parts);
    } else {
      walk(child);
      nextChildren.push(child);
    }
  }
  node.children = nextChildren;
}

function splitBoldText(text) {
  const regex = /\*\*([^*]+?)\*\*/g;
  const result = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    result.push({
      type: 'strong',
      children: [{ type: 'text', value: match[1] }],
    });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    result.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return result.length > 0 ? result : [{ type: 'text', value: text }];
}
