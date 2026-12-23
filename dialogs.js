import { h, toast, errorText } from "./ui.js";

function openSheet(dialog) {
  document.body.append(dialog);
  dialog.addEventListener("close", () => dialog.remove());
  // A click on the dimmed area outside the sheet closes it.
  dialog.addEventListener("pointerdown", event => { if (event.target === dialog) dialog.close(); });
  dialog.showModal();
  return dialog;
}

// fields: [{ name, label, value, max, options, rows, placeholder }]. save(values) may throw to keep the sheet open.
export function askForm({ title, fields, action = "保存", save }) {
  const inputs = fields.map(field => {
    const props = { class: "field", id: `ask-${field.name}`, name: field.name, maxlength: String(field.max ?? 80), value: field.value ?? "",
      placeholder: field.placeholder, autocomplete: "off", type: field.type };
    return field.rows ? h("textarea", { ...props, type: null, rows: field.rows }) : h("input", { ...props, list: field.options && `ask-${field.name}-list` });
  });
  const submit = h("button", { class: "pill go", type: "submit" }, action);
  const dialog = h("dialog", { class: "sheet", "aria-labelledby": "ask-title" }, h("form", { onsubmit: async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await save(Object.fromEntries(inputs.map(input => [input.name, input.value])));
      dialog.close();
    } catch (error) { toast(errorText(error)); }
    finally { submit.disabled = false; }
  } },
    h("h2", { id: "ask-title" }, title),
    fields.map((field, index) => h("div", {}, h("label", { class: "label", for: `ask-${field.name}` }, field.label), inputs[index],
      field.options && h("datalist", { id: `ask-${field.name}-list` }, field.options.map(value => h("option", { value }))))),
    h("div", { class: "foot" }, submit, h("button", { class: "pill", onclick: () => dialog.close() }, "取消"))));
  openSheet(dialog);
  inputs[0].focus();
  if (inputs[0].select) inputs[0].select();
}

export function askDelete({ title, text, run }) {
  const confirm = h("button", { class: "pill danger", onclick: async () => {
    confirm.disabled = true;
    try { await run(); dialog.close(); }
    catch (error) { toast(errorText(error)); confirm.disabled = false; }
  } }, "删除");
  const cancel = h("button", { class: "pill", onclick: () => dialog.close() }, "取消");
  const dialog = h("dialog", { class: "sheet", "aria-labelledby": "ask-title" }, h("form", { method: "dialog", onsubmit: event => event.preventDefault() },
    h("h2", { id: "ask-title" }, title), h("p", { class: "muted" }, text), h("div", { class: "foot" }, confirm, cancel)));
  openSheet(dialog);
  cancel.focus();
}
