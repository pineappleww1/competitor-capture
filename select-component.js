// Shared by the extension preview and exported offline prototypes.
(() => {
  if (customElements.get("research-select")) return;
  class ResearchSelect extends HTMLElement {
    constructor() {
      super();
      this.root = this.attachShadow({mode:"open"});
    }
    set config(config) {
      const doc = this.ownerDocument;
      const label = doc.createElement("label");
      const title = doc.createElement("span");
      title.textContent = config.label;
      title.style.cssText = "display:block;margin-bottom:6px;font-weight:550";
      const select = doc.createElement("select");
      const t = config.tokens || {};
      select.style.cssText = "box-sizing:border-box;max-width:100%;border:1px solid;padding:0 10px;font-family:inherit;cursor:pointer";
      Object.assign(select.style,{width:t.width+"px",height:t.height+"px",fontSize:t.fontSize+"px",borderRadius:t.radius+"px",
        borderColor:t.border,color:t.ink,backgroundColor:t.paper,outlineColor:t.accent,accentColor:t.accent});
      // Use an explicit accent marker so the caller's theme is visible even before focus.
      select.style.borderInlineStart = "3px solid " + t.accent;
      select.add(new Option(config.placeholder || "请选择","",true,true));
      for (const text of config.options) select.add(new Option(text,text));
      select.onchange = () => this.dispatchEvent(new CustomEvent("value-change",{bubbles:true,composed:true,detail:{value:select.value}}));
      label.append(title,select);
      this.root.replaceChildren(label);
      this.control = select;
    }
    get value() { return this.control?.value ?? ""; }
  }
  customElements.define("research-select",ResearchSelect);
})();
