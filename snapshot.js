// Runs in the extension's isolated world; no page scripts or network access.
(() => {
  const itemSelector = ".ant-form-item,.el-form-item,.arco-form-item,.ivu-form-item,.t-form__item,.semi-form-field,.n-form-item,[data-slot=form-item],.form-group,[data-field]";
  const controlSelector =
    "input:not([type=password]):not([type=hidden]),select,textarea,[role=combobox],[contenteditable=true]";
  const messages =
    "[role=alert],[role=status],[aria-live=assertive],[data-sonner-toast],.ant-message-notice,.ant-notification-notice,.ant-form-item-explain-error,.has-error .ant-form-explain,.ant-form-item-has-error .ant-form-item-explain,.ant-form-item-with-help .ant-form-explain,.el-message,.el-form-item__error,.arco-message,.ivu-message,.invalid-feedback";
  // Dialogs and drawers are usually portals outside <main>, but their controls belong to the page.
  const overlaySelector =
    "dialog,[role=dialog],[role=alertdialog],[aria-modal=true],.ant-modal,.ant-drawer,.el-dialog,.el-drawer,.arco-modal,.arco-drawer,.ivu-modal,.ivu-drawer,.ant-popover,.el-popover";
  // The site's own top bar and side bar (global search, account menu, site navigation).
  const shellSelector =
    "header,[role=banner],nav,[role=navigation],aside,.ant-layout-header,.ant-layout-sider,.ant-pro-global-header,.el-header,.el-aside,.arco-layout-header,.arco-layout-sider,[class*=global-header i],[class*=topbar i],[class*=top-bar i],[class*=navbar i]";
  const navigationSelector =
    "nav,aside,[role=navigation],[role=menubar],.ant-layout-sider,.ant-menu-root,.ant-menu-submenu-popup,.el-aside,.el-menu,.arco-layout-sider,.arco-menu";
  // Search bars above a list: their form items are filters, not fields of a record.
  const filterArea =
    "[role=search],.ant-form-inline,.el-form--inline,.ant-pro-table-search,[class*=filter i]:not([class*=backdrop-filter i]),[class*=search-form i],[class*=searchForm i],[class*=query i],[class*=condition i]";
  const isNavigation = (el) => Boolean(el?.closest(navigationSelector));
  function inPage(el, root = document.querySelector("main,[role=main]")) {
    if (el.closest(overlaySelector)) return true;
    const shell = el.closest(shellSelector);
    if (shell && !(root && root !== shell && root.contains(shell))) return false;
    return !root || root.contains(el);
  }
  function formControl(el) {
    // A form shown in a dialog edits a record even when its rows carry no known form-item class.
    const wrap = el.closest(itemSelector) || (el.closest(overlaySelector) && el.closest("form"));
    return Boolean(wrap && !wrap.parentElement?.closest(filterArea));
  }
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
  const itemLabel = "label,.ant-form-item-label,.el-form-item__label,.arco-form-label-item,.t-form__label";
  const star = /^\s*[*＊]|[*＊]\s*$/;
  // The required mark is often a decorative (aria-hidden) star, or drawn by the stylesheet.
  function starred(el) {
    const labels = [...(el.labels ?? []), el.closest(itemSelector)?.querySelector(itemLabel),
      ...(el.getAttribute("aria-labelledby")?.split(/\s+/) ?? []).map((id) => document.getElementById(id))];
    return labels.some((label) => label && (star.test(label.textContent) ||
      ["::before", "::after"].some((part) => /[*＊]/.test(getComputedStyle(label, part).content))));
  }
  const selectRoot = ".ant-select,.el-select,.ivu-select,.arco-select,.t-select";
  const chosenItem =
    ".ant-select-selection-item,.ant-select-selection-selected-value,.ant-select-content-has-value,.el-select__selected-item:not(.el-select__input-wrapper):not(.is-transparent),.ivu-select-selected-value,.arco-select-view-value";
  const placeholderText =
    '[data-placeholder],[class~=placeholder],[class*=-placeholder]:not([class*="placeholder:"]),[class*=_placeholder],[class~=text-muted-foreground],[aria-hidden=true],svg,script,style';
  // What a self-drawn select currently shows; its placeholder is not a value.
  function shownChoice(el, label) {
    const root = el.closest(selectRoot);
    let words = root ? Array.from(root.querySelectorAll(chosenItem)).filter((n) => n.checkVisibility()).map((n) => norm(n.innerText)).filter(Boolean) : [];
    if (!words.length && !el.matches("input,textarea,[data-placeholder]")) {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const parent = n.parentElement, skip = parent.closest(placeholderText);
        if (norm(n.data) && !(skip && skip !== el && el.contains(skip)) && parent.checkVisibility({ checkVisibilityCSS: true })) words.push(norm(n.data));
      }
      words = [words.join(" ")];
    }
    const value = words.join("、");
    return value === label ? "" : value;
  }
  const fieldLabel = (el) => rawLabel(el).replace(/^(?:[*＊]\s*)+|(?:\s*[*＊])+$/g, "");
  function rawLabel(el) {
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
            ?.querySelector(itemLabel),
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
      const choice = el.matches("[role=combobox]") && el.tagName !== "SELECT";
      let value = choice && !el.matches("input,textarea") ? "" : el.value ?? el.innerText;
      if (el.tagName === "SELECT") value = Array.from(el.selectedOptions, (o) => o.text).join("、");
      else if (el.matches("[type=checkbox],[type=radio]")) value = el.checked ? "选中" : "未选中";
      else if (choice && !value) value = shownChoice(el, label);
      return {
        label: str(label),
        type: (choice && el.tagName === "BUTTON" ? "combobox" : el.getAttribute("type")) || el.getAttribute("role") || el.localName,
        value: str(value, 180),
        required: !!(
          el.required ||
          el.getAttribute("aria-required") === "true" ||
          starred(el) ||
          wrap?.matches(".is-required,.ant-form-item-required") ||
          wrap?.querySelector(".ant-form-item-required,.is-required")
        ),
        placeholder: str(el.placeholder),
      };
    }
    const pageRoot = document.querySelector("main,[role=main]");
    const fields = nodes(document, controlSelector).filter(
      (el) => !el.querySelector("input[type=password]") && !el.matches("[type=password]") && inPage(el, pageRoot),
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
      .filter(panel => !isNavigation(panel) && panel.getBoundingClientRect().width > 12);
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
    // "Label：option option option" rows made of plain text, tags or checkboxes, common in CRM list pages.
    function labelRows(scope) {
      const choice = "input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],.ant-checkbox-wrapper,.ant-radio-wrapper,.ant-radio-button-wrapper,.ant-tag-checkable,.el-checkbox,.el-radio,.arco-checkbox,.arco-radio";
      const skip = "table,[role=table],[role=grid],[role=tablist],[role=menu],[role=listbox],.ant-breadcrumb,.ant-pagination,.el-pagination,.ant-descriptions,.el-descriptions,.ant-select-dropdown,.el-select-dropdown";
      const state = /(?:^|[\s_-])(?:active|selected|checked|current|cur|on)(?:$|[\s_-])/i;
      const picked = (item) => item.matches(active + ",[aria-selected=true],input:checked") ||
        item.querySelector(active + ",[aria-selected=true],input:checked") ||
        [item, ...item.querySelectorAll("[class]")].some((node) => state.test(node.getAttribute("class") || ""));
      const rows = [], found = [];
      for (const el of scope.querySelectorAll("div,li,dl,dd,section,fieldset,form,p,span")) {
        if (found.length >= 12) break;
        if (found.some((row) => row.contains(el)) || el.closest(skip)) continue;
        const lead = Array.prototype.find.call(el.childNodes, (n) =>
          n.nodeType === 1 ? !n.matches("script,style,svg,i") : n.nodeType === 3 && norm(n.data));
        if (!lead || (lead.nodeType === 1 && (lead.childElementCount > 2 || lead.matches(choice)
          || lead.querySelector(choice + ",input,select,textarea,button")))) continue;
        const leadText = norm(lead.textContent);
        const label = leadText.replace(/\s*[：:]$/, "");
        if (!label || leadText.length > 14 || /[：:]/.test(label)) continue;
        let items = Array.prototype.filter.call(el.children, (n) => n !== lead && !n.matches("script,style"));
        while (items.length === 1 && items[0].childElementCount) items = [...items[0].children];
        if (items.length < 2 || items.length > 40) continue;
        const options = [];
        let short = 0;
        for (const item of items) {
          const value = norm(item.textContent);
          if (!value || value.length > 24) continue;
          short++;
          if (!options.includes(value)) options.push(value);
        }
        if (options.length < 2 || short < items.length * 0.6) continue;
        const hasChoice = items.some((item) => item.matches(choice) || item.querySelector(choice));
        if (!/[：:]$/.test(leadText) && !hasChoice && !el.closest(filterArea)) continue;
        if (isNavigation(el) || formControl(el) || !inPage(el, pageRoot) || !seen(el)) continue;
        found.push(el);
        rows.push({
          label: str(label),
          options: options.slice(0, 30).map((value) => str(value)),
          selected: items.filter(picked).map((item) => str(item.textContent)).filter(Boolean),
        });
      }
      return rows;
    }
    const snap = {
      // 2: form selects are fields, controls outside <main> are not page fields, label rows are filters.
      rules: 2,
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
        .filter((el) => el.matches("select,[role=combobox]") && !formControl(el))
        .map((el) => ({ el, f: field(el) }))
        .filter(({ f }) => !f.required)
        .map(({ el, f }) => {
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
      if (formControl(group) || !inPage(group, pageRoot)) continue;
      const label = str(group.getAttribute("aria-label") || group.querySelector('label,[data-filter-label],.label,.filter-label')?.innerText
        || group.innerText.match(/^([^：:\n]{1,18})[：:]/)?.[1]);
      const selected = texts(group,active);
      const options = texts(group,'[role=radio],button,[data-option]');
      if (label && (selected.length || options.length > 1) && !snap.filters.some(f => f.label === label))
        snap.filters.push({label, selected, options});
    }
    for (const row of labelRows(pageRoot || document.body)) {
      let item = snap.filters.find(f => f.label === row.label);
      if (!item) snap.filters.push(row);
      else {
        if (!item.options?.length) item.options = row.options;
        if (!item.selected?.length) item.selected = row.selected;
      }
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
    const root = pageRoot || document.body;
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
  globalThis.competitorSnapshot = { capture, fieldLabel, scrub, visibleMessages, isMessage, isNavigation };
})();
