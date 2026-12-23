// Which product a web page belongs to, so recording can start without a form.
const SHARED_SUFFIX = new Set(["com", "net", "org", "gov", "edu", "co", "ac"]);
const tidy = value => String(value ?? "").replace(/\s+/g, " ").trim();
const plain = value => tidy(value).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export const hostOf = url => {
  try {
    const { protocol, host } = new URL(url);
    return /^https?:$/.test(protocol) ? host.replace(/^www\./, "") : "";
  } catch { return ""; }
};

// "app.example.com.cn" -> "example"
export function siteLabel(host) {
  const name = host.replace(/:\d+$/, "");
  if (/^[\d.]+$|^\[/.test(name)) return name;
  const parts = name.split(".");
  if (parts.length < 2) return name;
  const tail = parts.length > 2 && parts.at(-1).length === 2 && SHARED_SUFFIX.has(parts.at(-2)) ? 3 : 2;
  return parts.at(-tail);
}

export function productName({ host = "", siteName, appName, title } = {}) {
  const usable = value => value && value.length <= 24 && !/^https?:|^www\./i.test(value);
  for (const declared of [tidy(siteName), tidy(appName)]) if (usable(declared)) return declared;
  const label = siteLabel(host);
  const parts = tidy(title).split(/\s+[-–—·•:]\s+|\s*[|｜_]\s*/).map(tidy).filter(Boolean);
  // "订单列表 - Example" on example.com: the part that matches the address is the product.
  const match = parts.find(part => usable(part) && plain(label).length > 1
    && (plain(part).includes(plain(label)) || plain(part).length > 2 && plain(label).includes(plain(part))));
  if (match) return match;
  if (parts.length > 1 && usable(parts.at(-1))) return parts.at(-1);
  if (parts.length === 1 && usable(parts[0]) && parts[0].length <= 16) return parts[0];
  return (label ? label[0].toUpperCase() + label.slice(1) : "未命名产品").slice(0, 80);
}

// "订单列表 - Example" inside Example: the page is 订单列表.
export function pageName({ title, url } = {}, product = "") {
  const label = plain(siteLabel(hostOf(url)));
  const same = part => plain(part) === plain(product) || label.length > 1 && plain(part) === label;
  const part = tidy(title).split(/\s+[-–—·•:]\s+|\s*[|｜_]\s*/).map(tidy).filter(Boolean).find(item => !same(item));
  if (part) return part.slice(0, 60);
  try {
    const { pathname } = new URL(url);
    return pathname === "/" ? "首页" : decodeURIComponent(pathname).slice(0, 60);
  } catch { return ""; }
}

// The product this site was last saved under. Older libraries have no "sites", so fall back to step addresses.
export function projectForHost(state, host) {
  if (!host) return null;
  const known = state.projects.find(project => project.sites?.includes(host));
  if (known) return known;
  let best = null, latest = "";
  for (const project of state.projects) {
    for (const module of project.modules) for (const flow of module.flows) for (const step of flow.steps) {
      if (step.at > latest && hostOf(step.url) === host) { best = project; latest = step.at; }
    }
  }
  return best;
}

export const validIcon = value => typeof value === "string" && value.length <= 140000
  && /^data:image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : "";

// Injected into the page. Must stay self-contained.
export async function readSite(withIcon = true) {
  const meta = name => document.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.content ?? "";
  const links = [...document.querySelectorAll('link[rel~="icon" i],link[rel="apple-touch-icon" i]')]
    .map(link => ({ href: link.href, size: parseInt(link.sizes?.value) || (/svg/.test(link.type + link.href) ? 96 : 24) }))
    .sort((a, b) => Math.abs(a.size - 96) - Math.abs(b.size - 96)).map(link => link.href);
  let icon = "";
  if (!withIcon) return { siteName: meta("og:site_name"), appName: meta("application-name"), title: document.title, icon };
  const stop = AbortSignal.timeout(2500);
  for (const href of [...links.slice(0, 3), new URL("/favicon.ico", location.href).href]) {
    try {
      const response = await fetch(href, { signal: stop, credentials: "omit" });
      const blob = await response.blob();
      if (!response.ok || !blob.type.startsWith("image/") || blob.size > 100000 || !blob.size) continue;
      icon = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      break;
    } catch { /* The next address may allow it. */ }
  }
  return { siteName: meta("og:site_name"), appName: meta("application-name"), title: document.title, icon };
}
