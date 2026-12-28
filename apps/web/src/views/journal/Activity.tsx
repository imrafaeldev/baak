import { type CSSProperties } from "react";
import { fmt, localDay, when } from "../../i18n";
import { categoryNames, L, locale } from "./labels";
import { type Counts, type Granularity, type JournalBucket, type JournalResults, operations, zone } from "./model";

const categories = [...operations, "other"];
function split(ops: Counts) {
  const values: Counts = {};
  for (const [op, count] of Object.entries(ops)) {
    const key = categories.includes(op) ? op : "other";
    values[key] = (values[key] ?? 0) + count;
  }
  return values;
}

export function bucketLabel(key: string, size: Granularity) {
  if (size === "hour") {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: zone, timeZoneName: "shortOffset" }).format(new Date(key));
  }
  const iso = size === "month" ? `${key}-01` : size === "year" ? `${key}-01-01` : key;
  const date = new Date(`${iso}T12:00:00Z`);
  const parts: Intl.DateTimeFormatOptions = size === "day" ? { month: "short", day: "numeric" } :
    size === "month" ? { month: "short", year: "numeric" } : { year: "numeric" };
  return new Intl.DateTimeFormat(locale, { ...parts, timeZone: "UTC" }).format(date);
}

function fillBuckets(result: JournalResults) {
  const { buckets, granularity, start, end } = result;
  if (!buckets.length) return buckets;
  if (granularity === "hour") {
    // Step through elapsed time so repeated hours on a DST boundary stay distinct.
    const first = Date.parse(buckets[0].key);
    const hour = 3_600_000;
    const startMs = start ? Date.parse(start) : first;
    const begin = first + Math.floor((startMs - first) / hour) * hour;
    const values = new Map(buckets.map((b) => [Date.parse(b.key), b]));
    const filled: JournalBucket[] = [];
    for (let at = begin; at < Date.parse(end) && filled.length < 26; at += hour) {
      filled.push(values.get(at) ?? { key: new Date(at).toISOString(), count: 0, operations: {} });
    }
    // Some time zones move by a fraction of an hour. Keep their observed buckets intact.
    return buckets.every((b) => filled.includes(b)) ? filled : buckets;
  }
  // Calendar keys step through dates using UTC to avoid local DST boundaries.
  const suffix = granularity === "year" ? "-01-01" : granularity === "month" ? "-01" : "";
  const values = new Map(buckets.map((b) => [b.key, b]));
  const length = buckets[0].key.length;
  const first = start ? localDay(start).slice(0, length) : buckets[0].key;
  const last = localDay(new Date(Date.parse(end) - 1).toISOString()).slice(0, length);
  const date = new Date(`${first}${suffix}T12:00:00Z`);
  const filled: JournalBucket[] = [];
  while (filled.length < 70) {
    const key = date.toISOString().slice(0, length);
    if (key > last) return filled;
    filled.push(values.get(key) ?? { key, count: 0, operations: {} });
    if (granularity === "day") date.setUTCDate(date.getUTCDate() + 1);
    if (granularity === "month") date.setUTCMonth(date.getUTCMonth() + 1);
    if (granularity === "year") date.setUTCFullYear(date.getUTCFullYear() + 1);
  }
  return buckets;
}

export function Activity({ result, bucket, activeOp, selectBucket, selectOperation }: {
  result: JournalResults; bucket?: string; activeOp?: string;
  selectBucket: (value: string) => void; selectOperation: (value: string) => void;
}) {
  const buckets = fillBuckets(result);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const counts = split(result.operations);
  return (
    <>
      <dl className="journal-stats">
        {[[result.total, L.events], [result.distinctObjects, L.objects], [result.distinctAgents, L.agents], [result.distinctTasks, L.tasks]].map(([n, label]) => (
          <div key={label}><dt>{label}</dt><dd>{fmt(Number(n))}</dd></div>
        ))}
      </dl>
      {buckets.length > 0 && (
        <div className="journal-chart">
          <div className="journal-chart-label">
            <span>{L.daily}</span><small>{L.zone(zone)}</small>
          </div>
          <div className="journal-bars" role="group" aria-label={L.daily}>
            {buckets.map((b) => {
              const label = `${bucketLabel(b.key, result.granularity)} · ${fmt(b.count)}`;
              const distribution = split(b.operations);
              return (
                <button key={b.key} className="journal-bar" type="button" title={label} aria-label={label}
                  aria-pressed={bucket === b.key} disabled={!b.count}
                  onClick={() => selectBucket(bucket === b.key ? "" : b.key)}>
                  <span className="journal-bar-stack" style={{ "--height": `${Math.max(2, b.count / max * 100)}%` } as CSSProperties}>
                    {categories.map((op) => distribution[op] > 0 &&
                      <i key={op} data-op={op} style={{ flexGrow: distribution[op] }} />)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="journal-axis" aria-hidden="true">
            <span>{bucketLabel(buckets[0].key, result.granularity)}</span>
            {buckets.length > 1 && <span>{bucketLabel(buckets[buckets.length - 1].key, result.granularity)}</span>}
          </div>
        </div>
      )}
      <div className="journal-legend">
        {categories.filter((op) => op !== "other" || counts.other).map((op) => (
          <button key={op} type="button" data-op={op} aria-pressed={activeOp === op}
            disabled={op === "other" || !(counts[op] || activeOp === op)}
            onClick={() => selectOperation(activeOp === op ? "" : op)}>
            <i aria-hidden="true" />{categoryNames[op]} <strong>{fmt(counts[op] ?? 0)}</strong>
          </button>
        ))}
      </div>
      <details className="journal-chart-data">
        <summary>{L.list}</summary>
        <p>{result.start ? when(result.start) : L.allTime} · {when(result.end)} · {L.zone(zone)}</p>
        <ul>{buckets.map((b) => <li key={b.key}>
          <button type="button" className="link" disabled={!b.count} aria-pressed={bucket === b.key}
            onClick={() => selectBucket(bucket === b.key ? "" : b.key)}>
            {bucketLabel(b.key, result.granularity)} · {fmt(b.count)}
          </button>
        </li>)}</ul>
      </details>
    </>
  );
}
