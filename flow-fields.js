import { element } from "./ui.js";

export function setupFlowFields(form, getProjects) {
  const $ = id => form.querySelector("#" + id);
  const moduleInput = $("module-name");
  const moduleList = $("module-options");

  function closeModuleOptions() {
    moduleList.hidden = true;
    moduleInput.setAttribute("aria-expanded", "false");
    moduleInput.removeAttribute("aria-activedescendant");
  }

  function showModuleOptions() {
    const modules = getProjects().find(project => project.name === $("project-name").value.trim())?.modules ?? [];
    const query = moduleInput.value.trim().toLowerCase();
    const matches = modules.filter(module => module.name.toLowerCase().includes(query));
    moduleList.replaceChildren(...matches.map((module, index) => {
      const option = element("li", "", module.name);
      option.id = `module-option-${index}`;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      return option;
    }));
    moduleInput.removeAttribute("aria-activedescendant");
    moduleList.hidden = !matches.length;
    moduleInput.setAttribute("aria-expanded", String(!!matches.length));
  }

  function chooseModule(option) {
    moduleInput.value = option.textContent;
    closeModuleOptions();
  }

  moduleInput.onfocus = moduleInput.onclick = moduleInput.oninput = showModuleOptions;
  moduleInput.onblur = closeModuleOptions;
  moduleList.onmousedown = event => event.preventDefault();
  moduleList.onclick = event => {
    const option = event.target.closest('[role="option"]');
    if (option) chooseModule(option);
  };
  moduleInput.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (moduleList.hidden && ["ArrowDown", "ArrowUp"].includes(event.key)) showModuleOptions();
    if (moduleList.hidden) return;
    const active = moduleList.querySelector('[aria-selected="true"]');
    if (event.key === "Escape") {
      event.preventDefault();
      closeModuleOptions();
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      chooseModule(active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? active?.nextElementSibling || moduleList.firstElementChild
        : active?.previousElementSibling || moduleList.lastElementChild;
      active?.setAttribute("aria-selected", "false");
      next.setAttribute("aria-selected", "true");
      moduleInput.setAttribute("aria-activedescendant", next.id);
      next.scrollIntoView({ block: "nearest" });
    }
  };
  $("project-name").oninput = () => {
    moduleInput.value = "";
    closeModuleOptions();
  };
  return function resetFields(projectName = "") {
    $("project-name").value = projectName;
    $("module-name").value = "";
    $("custom-names").open = false;
    $("new-flow-name").value = "";
    $("project-options").replaceChildren(...getProjects().map(item => {
      const option = element("option");
      option.value = item.name;
      return option;
    }));
    closeModuleOptions();
  };
}
