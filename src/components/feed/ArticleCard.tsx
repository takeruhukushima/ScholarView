import Link from "next/link";

export interface ArticleCardProps {
  href: string;
  title: string;
  authorName: string;
  handle?: string | null;
  avatar?: string | null;
  createdAt: string;
  excerpt?: string;
  /** Extra byline, e.g. the record's co-author list. */
  coAuthors?: string;
}

function formatDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toLocaleDateString("ja-JP", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function initialOf(name: string): string {
  const trimmed = name.replace(/^@/, "").trim();
  return trimmed ? trimmed[0].toUpperCase() : "?";
}

export function ArticleCard({
  href,
  title,
  authorName,
  handle,
  avatar,
  createdAt,
  excerpt,
  coAuthors,
}: ArticleCardProps) {
  const date = formatDate(createdAt);
  return (
    <Link
      href={href}
      className="group block rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-200 hover:shadow-md md:p-5"
    >
      <div className="mb-3 flex min-w-0 items-center gap-2.5">
        {avatar ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote CDN avatar; static export has no image optimizer
          <img
            src={avatar}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-8 w-8 shrink-0 rounded-full bg-slate-100 object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700"
          >
            {initialOf(authorName)}
          </span>
        )}
        <div className="min-w-0 text-xs leading-tight">
          <p className="truncate font-semibold text-slate-800">{authorName}</p>
          <p className="truncate text-slate-500">
            {handle ? `@${handle}` : null}
            {handle && date ? " · " : null}
            {date ? <time dateTime={createdAt}>{date}</time> : null}
          </p>
        </div>
      </div>
      <h2 className="text-base font-bold leading-snug text-slate-900 group-hover:text-indigo-700 md:text-lg">
        {title}
      </h2>
      {coAuthors ? <p className="mt-1 text-[11px] text-slate-500">{coAuthors}</p> : null}
      {excerpt ? (
        <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">{excerpt}</p>
      ) : null}
    </Link>
  );
}
