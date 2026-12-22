const timestampPattern = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g;

export function linkifyTimestamps(content: string): string {
  return content.replace(timestampPattern, (match, time) => {
    const seconds = parseTimestampSeconds(time);
    if (seconds == null) return match;
    return `[${time}](timestamp:${seconds})`;
  });
}

export function parseTimestampSeconds(value: string): number | null {
  const parts = value.split(":").map((part) => part.trim());
  if (parts.length < 2 || parts.length > 3) return null;
  if (parts.some((part) => !/^\d+$/.test(part))) return null;
  const values = parts.map(Number);
  if (!values.every(Number.isFinite)) return null;
  const [hours, minutes, seconds] = parts.length === 3 ? values : [0, ...values];
  if (seconds >= 60 || (parts.length === 3 && minutes >= 60)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

export function parseTimestampHref(href: string): number | null {
  if (!href.startsWith("timestamp:")) return null;
  const raw = href.slice("timestamp:".length).trim();
  if (!/^\d+$/.test(raw)) return null;
  const seconds = Number(raw);
  return Number.isSafeInteger(seconds) ? seconds : null;
}

export function decorateMarkdownLinks(root: HTMLElement) {
  for (const link of root.querySelectorAll("a")) {
    if (link.getAttribute("href")?.startsWith("timestamp:")) {
      link.classList.add("chatTimestamp");
      link.removeAttribute("target");
      link.removeAttribute("rel");
    } else {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    }
  }
}

export function bindTimestampLinks(root: HTMLElement, seek: (seconds: number) => void) {
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a.chatTimestamp")?.getAttribute("href");
    if (!href?.startsWith("timestamp:")) return;
    event.preventDefault();
    event.stopPropagation();
    const seconds = parseTimestampHref(href);
    if (seconds != null) seek(seconds);
  });
}
