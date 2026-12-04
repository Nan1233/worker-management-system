type TextNode = Text;

function normalizeCapacityText(value: string): string {
  let next = value;
  next = next.replace(/Mỗi tài khoản quản lý được tạo tối đa 3 tổ trưởng\.?/gi, "Không giới hạn số lượng tổ trưởng.");
  next = next.replace(/Mỗi công đoạn chỉ có tối đa 1 Quản lý\.?/gi, "Không giới hạn số lượng Quản lý theo công đoạn.");
  next = next.replace(/Mỗi công đoạn tối đa 1 Quản lý\.?/gi, "Không giới hạn số lượng Quản lý theo công đoạn.");
  next = next.replace(/Mỗi công đoạn tối đa 3 tổ trưởng\.?/gi, "Không giới hạn số lượng tổ trưởng theo công đoạn.");
  next = next.replace(/Mỗi công đoạn đã đủ 3 tổ trưởng\.?/gi, "Không giới hạn số lượng tổ trưởng theo công đoạn.");
  next = next.replace(/(Tổ trưởng của bạn\s*\(\d+)\s*\/\s*3(\))/g, "$1$2");
  next = next.replace(/(Tổ trưởng\s*\(\d+)\s*\/\s*3(\))/g, "$1$2");
  return next;
}

function patchTextNode(node: TextNode): void {
  const current = node.nodeValue || "";
  const next = normalizeCapacityText(current);
  if (next !== current) node.nodeValue = next;
}

function patchDocument(root: Node): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: TextNode[] = [];
  let current: Node | null = walker.nextNode();
  while (current) {
    nodes.push(current as TextNode);
    current = walker.nextNode();
  }
  nodes.forEach(patchTextNode);
}

// Legacy wording compatibility only on personnel screens, never rewrite
// arbitrary report values or dates in the rest of the application.
function isPersonnelRoute(): boolean {
  return /^#\/(?:admin|admin-ops|manager|lead)\/workers(?:\/|$)/i.test(window.location.hash);
}
if (document.body) {
  let scheduled = false;
  const schedule = () => {
    if (!isPersonnelRoute() || scheduled || document.hidden) return;
    scheduled = true;
    window.requestAnimationFrame(() => {
      scheduled = false;
      if (isPersonnelRoute() && !document.hidden) patchDocument(document.body);
    });
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  window.addEventListener("hashchange", schedule);
  document.addEventListener("visibilitychange", schedule);
  schedule();
}
