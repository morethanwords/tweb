export default function replaceChildrenPolyfill() {
  if((Node as any).prototype.replaceChildren === undefined) {
    (Node as any).prototype.replaceChildren = function(...nodes: any[]) {
      this.textContent = '';
      if(nodes) {
        this.append(...nodes);
      }
    }
  }
}
