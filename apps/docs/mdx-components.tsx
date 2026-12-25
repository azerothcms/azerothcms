import type { MDXComponents } from "mdx/types"
import Link from "next/link"

const components: MDXComponents = {
  h1: (props) => (
    <h1
      className="mb-6 text-3xl font-bold tracking-tight sm:text-4xl"
      {...props}
    />
  ),
  h2: (props) => (
    <h2
      className="mt-10 border-t pt-7 text-xl font-semibold sm:text-2xl"
      {...props}
    />
  ),
  h3: (props) => <h3 className="mt-6 text-lg font-semibold" {...props} />,
  p: (props) => <p className="text-zinc-300" {...props} />,
  a: ({ href = "", children, ...props }) => (
    <Link
      href={href}
      className="text-amber-300 underline decoration-amber-300/40 underline-offset-4 hover:decoration-current"
      {...props}
    >
      {children}
    </Link>
  ),
  blockquote: (props) => (
    <blockquote
      className="border-l-2 border-amber-400 bg-amber-400/5 px-4 py-3 text-sm leading-7"
      {...props}
    />
  ),
  ul: (props) => (
    <ul className="list-disc space-y-2 pl-6 marker:text-amber-400" {...props} />
  ),
  ol: (props) => (
    <ol
      className="list-decimal space-y-2 pl-6 marker:text-amber-400"
      {...props}
    />
  ),
  pre: (props) => (
    <pre
      className="overflow-x-auto rounded-lg border bg-card p-4 text-sm leading-6 [&_.language-text]:whitespace-pre-wrap"
      {...props}
    />
  ),
  code: (props) => <code className="text-sm text-amber-200" {...props} />,
}
export function useMDXComponents() {
  return components
}
