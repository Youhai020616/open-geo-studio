import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../../lib/cn.js";
import { isExternalHttpUrl, safeUrlTransform } from "../../lib/markdown.js";

export interface SafeMarkdownProps {
  children: string;
  className?: string;
}

/**
 * Security-hardened Markdown renderer.
 * Always applies `safeUrlTransform` and `remark-gfm`, never injects raw HTML.
 */
export function SafeMarkdown({ children, className }: SafeMarkdownProps) {
  return (
    <div
      className={cn(
        "prose prose-slate max-w-none dark:prose-invert",
        "prose-headings:font-semibold prose-headings:tracking-tight",
        "prose-a:text-primary-600 dark:prose-a:text-primary-400 prose-a:no-underline hover:prose-a:underline",
        "prose-code:rounded prose-code:bg-slate-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-[0.875em] prose-code:before:content-none prose-code:after:content-none dark:prose-code:bg-slate-800/80",
        "prose-pre:rounded-lg prose-pre:border prose-pre:border-slate-200 prose-pre:bg-slate-900 dark:prose-pre:border-slate-800",
        "prose-table:overflow-hidden prose-table:rounded-lg prose-th:bg-slate-100/80 dark:prose-th:bg-slate-800/60",
        "prose-img:rounded-lg prose-img:border prose-img:border-slate-200 dark:prose-img:border-slate-800",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeUrlTransform}
        components={{
          a: ({ href, children: linkChildren, ...props }) => {
            const safeHref = href ? safeUrlTransform(href) : "";
            if (!safeHref) {
              return <span className="text-slate-500">{linkChildren}</span>;
            }
            const external = isExternalHttpUrl(safeHref);
            return (
              <a
                {...props}
                href={safeHref}
                target={external ? "_blank" : undefined}
                rel={external ? "noopener noreferrer" : undefined}
              >
                {linkChildren}
              </a>
            );
          },
          img: ({ src, alt, ...props }) => {
            const safeSrc = src ? safeUrlTransform(src) : "";
            if (!safeSrc) {
              return null;
            }
            return (
              <img
                {...props}
                src={safeSrc}
                alt={alt ?? ""}
                loading="lazy"
                className="my-4 max-h-[480px] w-auto rounded-lg border border-slate-200 object-contain dark:border-slate-800"
              />
            );
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
