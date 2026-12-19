"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import LineChart from "@/components/charts/LineChart";
import BarList, { type BarItem } from "@/components/charts/BarList";
import Donut from "@/components/charts/Donut";
import { pctChange, type DailyPoint } from "@/lib/analytics";
import { BRAND } from "@/lib/brand";

interface Summary {
  pageviews: number;
  prevPageviews: number;
  uniqueVisitors: number;
  prevUnique: number;
  actions: number;
  prevActions: number;
}

interface RecentEvent {
  id: string;
  createdAt: string;
  kind: string;
  action: string | null;
  path: string;
  product: string | null;
  device: string;
  browser: string | null;
  country: string | null;
  city: string | null;
}

interface VisitorActionEvent {
  id: string;
  createdAt: string;
  action: string;
  /** The work's title, or its id if it no longer exists; null for no work. */
  product: string | null;
  /** The work's current page, when it still exists. */
  href: string | null;
  path: string;
  place: string;
  device: string;
}

interface VisitorActionGroup {
  visitorId: string;
  /** Label of the visitor's strongest action. */
  strongest: string | null;
  intent: number;
  events: VisitorActionEvent[];
}

interface Props {
  range: number | "all";
  /** First day shown, YYYY-MM-DD (the first recorded event, for "all"). */
  since: string;
  /** False for "all": there is no previous period to compare with. */
  compare: boolean;
  summary: Summary;
  daily: DailyPoint[];
  topPages: BarItem[];
  topProducts: BarItem[];
  actionBreakdown: BarItem[];
  devices: BarItem[];
  browsers: BarItem[];
  referrers: BarItem[];
  countries: BarItem[];
  recentEvents: RecentEvent[];
  /** Actions grouped by visitor, newest visitor first. Its window is the
   *  period or 60 days, whichever is longer. */
  visitorActions: VisitorActionGroup[];
  /** How many days that window covers; null for "all". */
  visitorActionDays: number | null;
  /** True when the window had more actions than the list could hold. */
  actionsTruncated: boolean;
}

const RANGES: (number | "all")[] = [7, 30, 90, "all"];

function Card({
  label,
  value,
  prev,
  href,
}: {
  label: string;
  value: number;
  prev: number | null;
  /** Makes the card a link to the panel that explains the number. */
  href?: string;
}) {
  const d = prev === null ? null : pctChange(value, prev);
  const color = !d || d.up === null ? "text-gray-400" : d.up ? "text-green-600" : "text-red-500";
  const arrow = !d || d.up === null ? "" : d.up ? "▲" : "▼";
  const body = (
    <>
      <p className="text-xs uppercase tracking-wide text-gray-400">{label}</p>
      <p className="text-2xl font-semibold text-gray-900 mt-1">{value.toLocaleString()}</p>
      {d && (
        <p className={`text-xs mt-1 ${color}`}>
          {arrow} {d.text} <span className="text-gray-400">vs previous period</span>
        </p>
      )}
      {href && <p className="text-xs mt-2 text-brand group-hover:underline">See who did what ↓</p>}
    </>
  );
  return href ? (
    <a
      href={href}
      className="group block bg-white rounded-lg border border-gray-200 p-4 hover:border-brand/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
    >
      {body}
    </a>
  ) : (
    <div className="bg-white rounded-lg border border-gray-200 p-4">{body}</div>
  );
}

/** "2026-05-25" -> "25 May 2026" */
function longDate(iso: string) {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-CA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function Panel({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <div id={id} className="bg-white rounded-lg border border-gray-200 p-5 scroll-mt-20">
      <h2 className="text-sm font-semibold text-gray-700 mb-4">{title}</h2>
      {children}
    </div>
  );
}

export default function AnalyticsClient({
  range,
  since,
  compare,
  summary,
  daily,
  topPages,
  topProducts,
  actionBreakdown,
  devices,
  browsers,
  referrers,
  countries,
  recentEvents,
  visitorActions,
  visitorActionDays,
  actionsTruncated,
}: Props) {
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);

  function setRange(r: number | "all") {
    router.push(`/admin/analytics?range=${r}`);
  }

  const visibleEvents = showAll ? recentEvents : recentEvents.slice(0, 15);

  return (
    <div className="space-y-6">
      {/* Range selector */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-gray-800">Site Analytics</h1>
        <div className="inline-flex rounded-md border border-gray-300 overflow-hidden text-sm">
          {RANGES.map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`px-3 py-1.5 transition-colors ${
                r === range
                  ? "bg-brand text-white"
                  : "bg-white text-gray-600 hover:bg-gray-50"
              }`}
            >
              {r === "all" ? "All" : `${r}d`}
            </button>
          ))}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card label="Page views" value={summary.pageviews} prev={compare ? summary.prevPageviews : null} />
        <Card label="Unique visitors" value={summary.uniqueVisitors} prev={compare ? summary.prevUnique : null} />
        <Card
          label="Actions"
          value={summary.actions}
          prev={compare ? summary.prevActions : null}
          href={summary.actions > 0 ? "#actions" : undefined}
        />
      </div>

      {/* Time series */}
      <Panel title={range === "all" ? `Visits since ${longDate(since)}` : `Visits over the last ${range} days`}>
        <LineChart data={daily} />
      </Panel>

      {/* Two-column breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Panel title="Top pages">
          <BarList items={topPages} />
        </Panel>
        <Panel title="Most viewed artwork">
          <BarList items={topProducts} emptyText="No product views yet." />
        </Panel>
        <Panel title="Visitor actions">
          <BarList items={actionBreakdown} color="#c2705a" emptyText="No actions recorded yet." />
        </Panel>
        <Panel title="Devices">
          <Donut slices={devices} />
          {browsers.length > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <p className="text-xs font-medium text-gray-500 mb-2">Browsers</p>
              <BarList items={browsers} color="#7c9cf5" />
            </div>
          )}
        </Panel>
        <Panel title="Top referrers">
          <BarList items={referrers} color="#e0a93b" emptyText="No external referrers yet." />
        </Panel>
        <Panel title="Top countries">
          <BarList items={countries} color={BRAND.green} emptyText="No geo data yet." />
        </Panel>
      </div>

      {/* Who did what: the Actions card links here */}
      <Panel title="Actions by visitor" id="actions">
        <p className="-mt-2 mb-3 text-xs text-gray-500">
          {visitorActionDays === null ? "All time" : `Last ${visitorActionDays} days`}, newest first.
        </p>
        {/* Every visitor, newest first, in a box that scrolls on its own so a busy
            period doesn't push the rest of the dashboard down the page. Focusable,
            so the keyboard can scroll it. */}
        <div
          className="max-h-[32rem] overflow-y-auto pr-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
          tabIndex={0}
          role="region"
          aria-label="Actions by visitor, newest first"
        >
          <ActionsByVisitor groups={visitorActions} />
        </div>
        {actionsTruncated && (
          <p className="mt-3 text-xs text-gray-500">
            Only the most recent actions are listed.
          </p>
        )}
      </Panel>

      {/* Detail table */}
      <Panel title="Recent activity">
        {recentEvents.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">No activity yet.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-gray-400 border-b border-gray-200">
                    <th className="py-2 pr-3 font-medium">Time</th>
                    <th className="py-2 pr-3 font-medium">Event</th>
                    <th className="py-2 pr-3 font-medium">Page</th>
                    <th className="py-2 pr-3 font-medium">Device</th>
                    <th className="py-2 pr-3 font-medium">Location</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleEvents.map((e) => (
                    <tr key={e.id} className="border-b border-gray-50 last:border-0">
                      <td className="py-2 pr-3 text-gray-500 whitespace-nowrap">
                        {new Date(e.createdAt).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="py-2 pr-3">
                        {e.action ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-brand-tint text-brand text-xs font-medium">
                            {e.action}
                          </span>
                        ) : (
                          <span className="text-gray-400 text-xs">page view</span>
                        )}
                        {e.product && <span className="text-gray-500 text-xs ml-1.5">{e.product}</span>}
                      </td>
                      <td className="py-2 pr-3 text-gray-600 max-w-[220px] truncate" title={e.path}>
                        {e.path}
                      </td>
                      <td className="py-2 pr-3 text-gray-500 capitalize whitespace-nowrap">
                        {e.device}
                        {e.browser && <span className="text-gray-400"> · {e.browser}</span>}
                      </td>
                      <td className="py-2 pr-3 text-gray-500 whitespace-nowrap">
                        {[e.city, e.country].filter(Boolean).join(", ") || "unknown"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {recentEvents.length > 15 && (
              <button
                onClick={() => setShowAll((s) => !s)}
                className="mt-3 text-sm text-brand hover:underline"
              >
                {showAll ? "Show less" : `Show all ${recentEvents.length}`}
              </button>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

/** intentOf() from Buy Now opened upward: worth following up. */
const WARM_INTENT = 4;

function shortTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ActionsByVisitor({ groups }: { groups: VisitorActionGroup[] }) {
  if (groups.length === 0) {
    return <p className="text-sm text-gray-400 py-6 text-center">No actions yet.</p>;
  }
  return (
    <ol className="space-y-4">
      {groups.map((g, i) => {
        // The grouping keeps each visitor's actions oldest first; the owner reads
        // them newest first (Dec 2026), the same way the visitors are listed.
        const newestFirst = [...g.events].reverse();
        const latest = newestFirst[0];
        const places = [...new Set(g.events.map((e) => e.place))].join(" / ");
        const devices = [...new Set(g.events.map((e) => e.device))].join(" / ");
        const warm = g.intent >= WARM_INTENT;
        return (
          <li
            key={g.visitorId}
            className={`rounded-md border p-3 ${warm ? "border-brand/30 bg-brand-tint" : "border-gray-100"}`}
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
              <span className="font-medium text-gray-800">Visitor {i + 1}</span>
              <span className="text-gray-500">
                {places} · <span className="capitalize">{devices}</span>
              </span>
              <span className="text-gray-500">
                · {g.events.length} {g.events.length === 1 ? "action" : "actions"}
              </span>
              {g.strongest && warm && (
                <span className="inline-block px-1.5 py-0.5 rounded bg-brand text-white text-xs font-medium">
                  {g.strongest}
                </span>
              )}
              {latest && <span className="text-xs text-gray-500 ml-auto">last seen {shortTime(latest.createdAt)}</span>}
            </div>
            <ul className="mt-2 space-y-1 text-sm">
              {newestFirst.map((e) => (
                <li key={e.id} className="flex flex-wrap gap-x-2 text-gray-600">
                  <span className="text-gray-500 whitespace-nowrap tabular-nums">{shortTime(e.createdAt)}</span>
                  <span>{e.action}</span>
                  {e.product &&
                    (e.href ? (
                      <a
                        href={e.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-brand underline underline-offset-2 hover:no-underline"
                      >
                        {e.product}
                      </a>
                    ) : (
                      <span className="text-gray-800">{e.product}</span>
                    ))}
                  {!e.product && <span className="text-gray-500">on {e.path}</span>}
                </li>
              ))}
            </ul>
          </li>
        );
      })}
    </ol>
  );
}
