import { element } from "./ui.js";

function setupCombobox(input, list, getOptions, onChange) {
  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function show() {
    const query = input.value.trim().toLowerCase();
    const matches = getOptions().filter(item => item.name.toLowerCase().includes(query));
    list.replaceChildren(...matches.map((item, index) => {
      const option = element("li", "", item.name);
      option.id = `${list.id}-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      return option;
    }));
    input.removeAttribute("aria-activedescendant");
    list.hidden = !matches.length;
    input.setAttribute("aria-expanded", String(!!matches.length));
  }

  function choose(option) {
    if (input.value !== option.textContent) {
      input.value = option.textContent;
      onChange?.();
    }
    close();
  }

  input.onfocus = input.onclick = show;
  input.oninput = () => {
    onChange?.();
    show();
  };
  input.onblur = close;
  list.onmousedown = event => event.preventDefault();
  list.onclick = event => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(option);
  };
  input.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (list.hidden && ["ArrowDown", "ArrowUp"].includes(event.key)) show();
    if (list.hidden) return;
    const active = list.querySelector('[aria-selected="true"]');
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? active?.nextElementSibling || list.firstElementChild
        : active?.previousElementSibling || list.lastElementChild;
      active?.setAttribute("aria-selected", "false");
      next.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", next.id);
      next.scrollIntoView({ block: "nearest" });
    }
  };
  return close;
}

export function setupFlowFields(form, getProjects) {
  const project = form.elements.project;
  const module = form.elements.module;
  const closeModules = setupCombobox(module, form.querySelector("#module-options"), () =>
    getProjects().find(item => item.name === project.value.trim())?.modules ?? []);
  const closeProjects = setupCombobox(project, form.querySelector("#project-options"), getProjects, () => {
    module.value = "";
    closeModules();
  });
  return () => {
    form.reset();
    form.querySelector("#custom-names").open = false;
    closeProjects();
    closeModules();
  };
}
