// Shows FIXES.md on the dashboard. A tiny renderer for the few Markdown features the file uses:
// headings, paragraphs, **bold**, `code`.
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";

export const dynamic = "force-dynamic";

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    return part;
  });
}

export default function FixesPage() {
  let md = "";
  try {
    md = fs.readFileSync(path.join(process.cwd(), "FIXES.md"), "utf8");
  } catch {
    md = "# FIXES\n\nFIXES.md wurde nicht gefunden.";
  }
  const blocks = md.split(/\n\s*\n/);
  return (
    <main className="page narrow">
      <p><Link href="/">← Zurück zum Dashboard</Link></p>
      <article className="prose">
        {blocks.map((b, i) => {
          const text = b.trim();
          if (text.startsWith("## ")) return <h2 key={i}>{inline(text.slice(3))}</h2>;
          if (text.startsWith("# ")) return <h1 key={i}>{inline(text.slice(2))}</h1>;
          return <p key={i}>{inline(text.replace(/\n/g, " "))}</p>;
        })}
      </article>
    </main>
  );
}
