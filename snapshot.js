// Runs in the extension's isolated world; no page scripts or network access.
(() => {
  const itemSelector = ".ant-form-item,.el-form-item,.arco-form-item,.ivu-form-item,.form-group,[data-field]";
  const controlSelector =
    "input:not([type=password]):not([type=hidden]),select,textarea,[role=combobox],[contenteditable=true]";
  const messages =
    "[role=alert],[role=status],[aria-live=assertive],[data-sonner-toast],.ant-message-notice,.ant-notification-notice,.ant-form-item-explain-error,.el-message,.el-form-item__error,.arco-message,.ivu-message,.invalid-feedback";
  const scrub = (value, mask) =>
    mask
      ? value
          .replace(/[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[邮箱]")
          .replace(/\+\d{1,3}(?:[ ()-]*\d){7,12}(?!\d)/g, "[手机号]")
          .replace(/(?<!\d)(?:\+?86[ -]?)?1[3-9](?:[ -]?\d){9}(?!\d)/g, "[手机号]")
      : value;
  const norm = (value) =>
    String(value ?? "")
      .replace(/\s+/g, " ")
      .trim();
  function fieldLabel(el) {
    // Wrapping labels often contain a select; its options are not part of the field name.
    function labelText(label) {
      if (!label) return "";
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      const words = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (
          !n.parentElement.closest(
            "input,select,textarea,[role=combobox],script,style,[hidden],[aria-hidden=true]",
          )
        )
          words.push(n.data);
      }
      return norm(words.join(" "));
    }
    return norm(
      labelText(el.labels?.[0]) ||
        el.getAttribute("aria-label") ||
        el
          .getAttribute("aria-labelledby")
          ?.split(/\s+/)
          .map((id) => document.getElementById(id)?.innerText)
          .filter(Boolean)
          .join(" ") ||
        labelText(
          el
            .closest(itemSelector)
            ?.querySelector("label,.ant-form-item-label,.el-form-item__label,.arco-form-label-item"),
        ) ||
        el.placeholder ||
        el.name,
    );
  }
  const inViewport = (rect) =>
    rect.width > 0 &&
    rect.height > 0 &&
    rect.right > 0 &&
    rect.bottom > 0 &&
    rect.left < innerWidth &&
    rect.top < innerHeight;
  function visible(el) {
    if (
      !el ||
      el.closest("[aria-hidden=true],[hidden]") ||
      !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    )
      return false;
    const rect = el.getBoundingClientRect();
    if (!inViewport(rect)) return false;
    let left = Math.max(0, rect.left),
      right = Math.min(innerWidth, rect.right);
    let top = Math.max(0, rect.top),
      bottom = Math.min(innerHeight, rect.bottom);
    for (
      let parent = el.parentElement;
      parent && parent !== document.documentElement;
      parent = parent.parentElement
    ) {
      const style = getComputedStyle(parent);
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const bounds = parent.getBoundingClientRect();
      if (style.overflowX !== "visible") {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (style.overflowY !== "visible") {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
      if (right <= left || bottom <= top) return false;
    }
    return true;
  }
  function visibleMessages(mask) {
    return [
      ...new Set(
        Array.from(document.querySelectorAll(messages))
          .filter(visible)
          .map((el) => scrub(norm(el.innerText), mask).slice(0, 100))
          .filter(Boolean),
      ),
    ].slice(0, 20);
  }

  function capture(mask = true) {
    const str = (v, max = 100) => scrub(norm(v), mask).slice(0, max);
    const nodes = (root, selector, limit = 32) => {
      const out = [];
      for (const el of root.querySelectorAll(selector)) {
        if (visible(el)) out.push(el);
        if (out.length >= limit) break;
      }
      return out;
    };
    const texts = (root, selector) => [
      ...new Set(
        nodes(root, selector)
          .map((el) => str(el.innerText || el.getAttribute("aria-label")))
          .filter(Boolean),
      ),
    ];
    function field(el) {
      const wrap = el.closest(itemSelector);
      const label = fieldLabel(el);
      let value = el.value ?? el.innerText;
      if (el.tagName === "SELECT") value = Array.from(el.selectedOptions, (o) => o.text).join("、");
      else if (el.matches("[type=checkbox],[type=radio]")) value = el.checked ? "选中" : "未选中";
      else if (el.matches("[role=combobox]") && !value)
        value = el
          .closest(".ant-select,.el-select")
          ?.querySelector(".ant-select-selection-item,.el-select__selected-item")?.innerText;
      return {
        label: str(label),
        type: el.getAttribute("type") || el.getAttribute("role") || el.localName,
        value: str(value, 180),
        required: !!(
          el.required ||
          el.getAttribute("aria-required") === "true" ||
          /^\s*\*/.test(label) ||
          wrap?.matches(".is-required,.ant-form-item-required") ||
          wrap?.querySelector(".ant-form-item-required,.is-required")
        ),
        placeholder: str(el.placeholder),
      };
    }
    const fields = nodes(document, controlSelector).filter(
      (el) => !el.querySelector("input[type=password]") && !el.matches("[type=password]"),
    );
    const dialog = nodes(document, "dialog[open],[role=dialog],[aria-modal=true]", 1)[0];
    const buttons = "button,[role=button],input[type=submit]";
    const totals = texts(
      document,
      ".ant-pagination-total-text,.el-pagination__total,.arco-pagination-total,[data-total]",
    );
    const empty = texts(
      document,
      ".ant-empty-description,.el-table__empty-text,.arco-empty-description,[data-empty]",
    );
    const snap = {
      breadcrumb: texts(
        document,
        ".ant-breadcrumb-link,.el-breadcrumb__inner,[aria-label*=breadcrumb i] li,[aria-label*=面包屑] li",
      ),
      nav: texts(
        document,
        "nav [aria-current=page],aside [aria-current=page],.ant-menu-item-selected,.el-menu-item.is-active",
      ).join(" / "),
      tabs: nodes(document, "[role=tab],.el-tabs__item,.ant-tabs-tab").map((el) => ({
        label: str(el.innerText),
        selected: el.matches("[aria-selected=true],.is-active,.ant-tabs-tab-active"),
      })),
      fields: fields.map(field),
      tables: nodes(document, "table,[role=table],[role=grid]", 6).map((el, i) => ({
        headers: texts(el, "th,[role=columnheader]"),
        visibleRows: nodes(el, "tbody tr,[role=row]", 1000).filter((row) =>
          row.querySelector("td,[role=cell],[role=gridcell]"),
        ).length,
        rows: nodes(el, "tbody tr,[role=row]")
          .map((row) => nodes(row, "td,[role=cell],[role=gridcell]").map((cell) => str(cell.innerText, 40)))
          .filter((row) => row.length)
          .slice(0, 5),
        total: totals[i] || "",
        empty: empty[i] || "",
      })),
      buttons: texts(document, buttons),
      filters: fields
        .filter((el) => el.matches("select,[role=combobox]"))
        .map((el) => {
          const f = field(el);
          let list = document.getElementById(
            el.getAttribute("aria-controls") || el.getAttribute("aria-owns"),
          );
          if (!visible(list) && el.getAttribute("aria-expanded") === "true") {
            const open = nodes(document, "[role=listbox],.ant-select-dropdown,.el-select-dropdown").filter(
              (node) => node.querySelector("[role=option],li") && node.getBoundingClientRect().width > 12,
            );
            if (open.length === 1) list = open[0];
          }
          return {
            label: f.label,
            options: el.options
              ? Array.from(el.options)
                  .filter((o) => !o.hidden && (el.multiple || el.size > 1))
                  .slice(0, 30)
                  .map((o) => str(o.text))
              : visible(list)
                ? texts(list, "[role=option],li")
                : [],
            selected:
              el.tagName === "SELECT"
                ? Array.from(el.selectedOptions, (o) => str(o.text))
                : f.value
                  ? [f.value]
                  : [],
          };
        }),
      messages: visibleMessages(mask),
      dialog: dialog
        ? {
            title: str(
              dialog.getAttribute("aria-label") ||
                dialog.querySelector("h1,h2,h3,[role=heading],.ant-modal-title,.el-dialog__title")?.innerText,
            ),
            fields: fields.filter((el) => dialog.contains(el)).map(field),
            buttons: texts(dialog, buttons),
          }
        : null,
      text: "",
    };
    const root = document.querySelector("main,[role=main]") || document.body;
    if (root) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let n = walker.nextNode(); n && snap.text.length < 2000; n = walker.nextNode()) {
        const el = n.parentElement;
        if (
          !el ||
          el.closest("script,style,textarea,input,select,[hidden],[aria-hidden=true]") ||
          !norm(n.data) ||
          !visible(el)
        )
          continue;
        range.selectNodeContents(n);
        if (inViewport(range.getBoundingClientRect())) snap.text += " " + str(n.data, 2000);
      }
      snap.text = snap.text.trim().slice(0, 2000);
    }
    const bytes = () => new TextEncoder().encode(JSON.stringify(snap)).length;
    while (bytes() > 10240 && snap.text) snap.text = snap.text.slice(0, Math.max(0, snap.text.length - 256));
    for (const table of snap.tables) while (bytes() > 10240 && table.rows.length) table.rows.pop();
    for (const list of [
      snap.filters,
      snap.buttons,
      snap.tabs,
      snap.tables,
      snap.breadcrumb,
      snap.dialog?.fields,
      snap.fields,
      snap.messages,
      snap.dialog?.buttons,
    ]) {
      while (list?.length && bytes() > 10240) list.pop();
    }
    while (bytes() > 10240 && snap.nav) snap.nav = snap.nav.slice(0, Math.max(0, snap.nav.length - 128));
    return snap;
  }
  globalThis.competitorSnapshot = { capture, fieldLabel, scrub, visibleMessages };
})();
