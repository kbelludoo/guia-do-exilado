import type { Pob2Tree, Pob2TreeNode } from '../../../../ipc/types';

// Some passives have another name and effect for one class or ascendancy, like PoB shows them (class first).
export function nodeFor(tree: Pob2Tree | null | undefined, id: number, classId?: number | null, ascendClassId?: number | null): Pob2TreeNode | undefined {
  const node = tree?.nodes[String(id)];
  if (!tree || !node?.byClass) return node;
  const cls = tree.classes.find((c) => c.id === classId);
  const ascendancy = cls?.ascendancies[(ascendClassId ?? 0) - 1]?.name;
  const own = node.byClass[cls?.name ?? ''] ?? node.byClass[ascendancy ?? ''];
  return own ? { ...node, ...own } : node;
}
