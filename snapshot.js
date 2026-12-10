// Runs in the extension's isolated world; no page scripts or network access.
(() => {
  const itemSelector = ".ant-form-item,.el-form-item,.arco-form-item,.ivu-form-item,.form-group,[data-field]";
  const controlSelector =
    "input:not([type=password]):not([type=hidden]),select,textarea,[role=combobox],[contenteditable=true]";
  const messages =
    "[role=alert],[role=status],[aria-live=assertive],[data-sonner-toast],.ant-message-notice,.ant-notification-notice,.ant-form-item-explain-error,.has-error .ant-form-explain,.ant-form-item-has-error .ant-form-item-explain,.ant-form-item-with-help .ant-form-explain,.el-message,.el-form-item__error,.arco-message,.ivu-message,.invalid-feedback";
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
  function visible(el, clips) {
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
      let clip = clips?.get(parent);
      if (clip === undefined) {
        const style = getComputedStyle(parent);
        clip = style.overflowX === "visible" && style.overflowY === "visible" ? null :
          {overflowX:style.overflowX, overflowY:style.overflowY, bounds:parent.getBoundingClientRect()};
        clips?.set(parent,clip);
      }
      if (!clip) continue;
      const {bounds} = clip;
      if (clip.overflowX !== "visible") {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      if (clip.overflowY !== "visible") {
        top = Math.max(top, bounds.top);
        bottom = Math.min(bottom, bounds.bottom);
      }
      if (right <= left || bottom <= top) return false;
    }
    return true;
  }
  function isMessage(el) {
    return !el.matches('[role=status]') || el.matches('[role=status][aria-live=assertive],.ant-message-notice,.el-message,[data-sonner-toast]')
      || /成功|失败|错误|请(?:先|选择|填写|添加)|已(?:保存|提交|删除)|必填|required|success|failed|error/i.test(el.innerText);
  }
  function visibleMessages(mask) {
    return [
      ...new Set(
        Array.from(document.querySelectorAll(messages))
          .filter(el => visible(el) && isMessage(el))
          .map((el) => scrub(norm(el.innerText), mask).slice(0, 100))
          .filter(Boolean),
      ),
    ].slice(0, 20);
  }

  function capture(mask = true, fieldHint = "") {
    const started = performance.now();
    const clips = new WeakMap(), visibility = new WeakMap();
    const seen = el => {
      if (!el) return false;
      if (!visibility.has(el)) visibility.set(el,visible(el,clips));
      return visibility.get(el);
    };
    const str = (v, max = 100) => scrub(norm(v), mask).slice(0, max);
    const nodes = (root, selector, limit = 32) => {
      const out = [];
      for (const el of root.querySelectorAll(selector)) {
        if (seen(el)) out.push(el);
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
    const focused = document.activeElement;
    const focusedField = focused?.matches(controlSelector) && !focused.matches('[type=password]')
      ? str(fieldLabel(focused)) : "";
    const menus = [];
    const optionSelector = '[role=option],[role=menuitem],.ant-select-item-option,.ant-select-dropdown-menu-item,.el-select-dropdown__item,.ivu-select-item,.arco-select-option,li';
    const panels = nodes(document, '[role=listbox],[role=menu],.ant-select-dropdown,.el-select-dropdown,.ivu-select-dropdown,.arco-select-popup,.dropdown-menu')
      .filter(panel => !panel.closest("nav,aside,[role=menubar]") && panel.getBoundingClientRect().width > 12);
    for (const panel of panels) {
      if (panels.some(parent => parent !== panel && parent.contains(panel))) continue;
      const options = [];
      let truncated = false;
      for (const el of panel.querySelectorAll(optionSelector)) {
        if (el.querySelector(optionSelector) || !seen(el)) continue;
        const value = scrub(norm(el.innerText || el.getAttribute("aria-label")),mask);
        if (!value) continue;
        if (options.length === 100) { truncated = true; break; }
        if (value.length > 512) truncated = true;
        options.push(value.slice(0,512));
      }
      if (!options.length) continue;
      const owner = fields.find(el => [el.getAttribute("aria-controls"),el.getAttribute("aria-owns")].some(ids =>
        ids?.split(/\s+/).some(id => {const list=document.getElementById(id);return list && (list===panel || panel.contains(list));})));
      const label = (owner && str(fieldLabel(owner))) || str(panel.getAttribute("aria-label")) || fieldHint || focusedField;
      menus.push({field:label, options, truncated});
    }
    const snap = {
      captureMs: 999999, focusedField, menus,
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
        rows: nodes(el, "tbody tr,[role=row]", 5)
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
    const active = '[aria-checked=true],[aria-pressed=true],.active,.is-active,.selected,.is-selected';
    for (const group of nodes(document,'[data-filter],[role=radiogroup],.filter-item,.filter-group,.filter-row,[class*="filterItem"],[class*="filter-row"]')) {
      const label = str(group.getAttribute("aria-label") || group.querySelector('label,[data-filter-label],.label,.filter-label')?.innerText
        || group.innerText.match(/^([^：:\n]{1,18})[：:]/)?.[1]);
      const selected = texts(group,active);
      if (label && selected.length && !snap.filters.some(f => f.label === label))
        snap.filters.push({label, selected, options:texts(group,'[role=radio],button,[data-option]')});
    }
    // Some CRMs render their applied criteria as removable "field-value" chips.
    for (const area of nodes(document,'[data-selected-filters],[class$="-selectArea"],.selected-filters,.filter-tags')) {
      const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
      for (let n=walker.nextNode(); n; n=walker.nextNode()) {
        const pair = norm(n.data).match(/^([^：:\-]{1,24})[：:\-]\s*(.{1,60})$/);
        if (!pair || !seen(n.parentElement)) continue;
        const label = str(pair[1]), value = str(pair[2]);
        let item = snap.filters.find(f => f.label === label);
        if (!item) { item = {label,options:[],selected:[]}; snap.filters.push(item); }
        if (!item.selected.includes(value)) item.selected.push(value);
      }
    }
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
          !seen(el)
        )
          continue;
        range.selectNodeContents(n);
        if (inViewport(range.getBoundingClientRect())) {
          const value = str(n.data, 2000);
          snap.text += " " + value;
          if (value.length <= 50 && /(?:不能为空|不可为空|为必填项)[！!。]?$/.test(value)
            && !snap.messages.includes(value) && snap.messages.length < 20) snap.messages.push(value);
        }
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
    for (const menu of menus) {
      while (menu.options.length && bytes() > 10240) { menu.options.pop(); menu.truncated = true; }
    }
    while (menus.length && bytes() > 10240) menus.pop();
    snap.captureMs = Math.round((performance.now() - started) * 10) / 10;
    console.debug("竞品影档 · 文字快照耗时", snap.captureMs, "ms");
    return snap;
  }
  globalThis.competitorSnapshot = { capture, fieldLabel, scrub, visibleMessages, isMessage };
})();
