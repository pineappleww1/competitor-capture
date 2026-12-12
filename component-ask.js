// Confirmation / rename dialog for the component library.
// The dialog form lists "确定" first so Enter submits it; CSS keeps it on the right.
// Esc and "取消" never confirm: returnValue is cleared before every opening, and only an explicit "ok" counts.
export function ask(dialog, { title, text, value }) {
  const $ = sel => dialog.querySelector(sel);
  const rename = value !== undefined;
  $("[data-ask=title]").textContent = title;
  $("[data-ask=text]").textContent = text;
  const input = $("[data-ask=input]");
  input.hidden = !rename;
  input.value = value ?? "";
  const ok = $("[data-ask=ok]");
  ok.textContent = rename ? "保存" : "删除";
  ok.classList.toggle("danger", !rename);
  dialog.returnValue = "";
  dialog.showModal();
  if (rename) input.select();
  else ok.focus();
  return new Promise(resolve => dialog.addEventListener("close", () => {
    const confirmed = dialog.returnValue === "ok";
    resolve(rename ? (confirmed ? input.value.trim() : null) : confirmed);
  }, { once: true }));
}
