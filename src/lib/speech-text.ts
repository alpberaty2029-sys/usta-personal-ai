/** Turn Markdown into text that sounds natural when read aloud. */
export function toSpeakableText(markdown: string): string {
  return (
    markdown
      // Code is shown on screen, not read out.
      .replace(/```[\s\S]*?(```|$)/g, " ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/^\s*[-*+]\s+/gm, "")
      .replace(/^\s*\d+[.)]\s+/gm, "")
      .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
      .replace(/\|/g, ", ")
      .replace(/(\*\*|__)(.*?)\1/g, "$2")
      .replace(/(\*|_)(.*?)\1/g, "$2")
      .replace(/~~(.*?)~~/g, "$1")
      .replace(/<[^>]+>/g, "")
      .replace(/[\p{Extended_Pictographic}️]/gu, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n+\s*/g, "\n")
      .trim()
  );
}

/**
 * Collect streamed text and release whole sentences, so speech can start before the reply
 * finishes. Code blocks are held back until they close so they can be skipped as a whole.
 */
export class SentenceChunker {
  private buffer = "";

  constructor(private readonly minLength = 24) {}

  push(delta: string): string[] {
    this.buffer += delta;
    const ready: string[] = [];
    while (true) {
      const boundary = this.findBoundary();
      if (boundary === -1) break;
      const sentence = toSpeakableText(this.buffer.slice(0, boundary));
      this.buffer = this.buffer.slice(boundary);
      if (sentence) ready.push(sentence);
    }
    return ready;
  }

  flush(): string[] {
    const rest = toSpeakableText(this.buffer);
    this.buffer = "";
    return rest ? [rest] : [];
  }

  /** The end of the first complete sentence that is not inside an unfinished code block. */
  private findBoundary(): number {
    const pattern = /[.!?…:;](?=\s)|\n\n|\n(?=\s*[-*+\d#])/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(this.buffer))) {
      const end = match.index + match[0].length;
      const fences = this.buffer.slice(0, end).match(/```/g)?.length ?? 0;
      if (fences % 2 === 1) continue;
      if (end >= this.minLength) return end;
    }
    return -1;
  }
}
