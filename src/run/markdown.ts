const REFERENCE_DEFINITION = /^\s*\[([^\]]+)\]:\s*(\S+)\s*$/;

function inlineReferenceStyleLinks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const definitions = new Map<string, string>();
  for (const line of lines) {
    const match = line.match(REFERENCE_DEFINITION);
    if (!match?.[1] || !match[2]) continue;
    definitions.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  if (definitions.size === 0) return markdown;

  const used = new Set<string>();
  const inlined = markdown.replace(
    /\[([^\]]+)\]\[([^\]]*)\]/g,
    (full, rawLabel: string, rawRef: string) => {
      const label = rawLabel.trim();
      const ref = rawRef.trim();
      const key = (ref || label).toLowerCase();
      const url = definitions.get(key);
      if (!url) return full;
      used.add(key);
      return `[${label}](${url})`;
    },
  );

  if (used.size === 0) return inlined;
  return inlined
    .split(/\r?\n/)
    .filter((line) => {
      const match = line.match(REFERENCE_DEFINITION);
      if (!match?.[1]) return true;
      return !used.has(match[1].trim().toLowerCase());
    })
    .join("\n");
}

function materializeInlineLinks(line: string): string {
  return line.replace(/(?<!!)\[([^\]]+)\]\((\S+?)\)/g, (full, label: string, url: string) => {
    const trimmed = label.trim();
    return trimmed ? `${trimmed}: ${url}` : full;
  });
}

export function prepareMarkdownForTerminalStreaming(markdown: string): string {
  const out: string[] = [];
  let inSourceFence = false;
  let inRenderedFence = false;
  let previousBlank = false;
  const lines = markdown.split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    const fence = line.trimStart().startsWith("```");
    if (fence) inSourceFence = !inSourceFence;
    let rendered = fence || inSourceFence ? line : materializeInlineLinks(line);
    if (index < lines.length - 1 && rendered.endsWith("\r")) rendered = rendered.slice(0, -1);
    // An expanded link label can itself start a fence.
    if (rendered.trimStart().startsWith("```")) inRenderedFence = !inRenderedFence;
    const blank = !inRenderedFence && !rendered.trim();
    if (!blank || !previousBlank) out.push(blank ? "" : rendered);
    previousBlank = blank;
  }
  return out.join("\n");
}

export function prepareMarkdownForTerminal(markdown: string): string {
  // Only complete documents can use definitions that follow a reference.
  return prepareMarkdownForTerminalStreaming(inlineReferenceStyleLinks(markdown));
}
