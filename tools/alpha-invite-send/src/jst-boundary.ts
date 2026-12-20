/**
 * Scheduled slot is 07:00 Asia/Tokyo (JST, UTC+9). LumiPC runs on SE Asia Standard Time (UTC+7),
 * so the trigger must carry an explicit +09:00 offset: 07:00+09:00 == 05:00 local.
 * The send date is a required input (decided by the CEO); the time of day is fixed.
 */
export function jst0700Boundary(startAt: string): string {
  const s = startAt.trim();
  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/,
  );
  if (!m) {
    throw new Error("StartAt must be yyyy-MM-dd, or yyyy-MM-ddT07:00:00+09:00 (07:00 JST)");
  }
  const [, y, mo, d, hh, mm, ss, off] = m;
  const probe = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (
    probe.getUTCFullYear() !== Number(y) ||
    probe.getUTCMonth() !== Number(mo) - 1 ||
    probe.getUTCDate() !== Number(d)
  ) {
    throw new Error("StartAt has an invalid calendar date");
  }
  if (off && off !== "+09:00" && off !== "+0900" && off !== "+09") {
    throw new Error("StartAt offset must be +09:00 (JST); refusing a different offset");
  }
  if (hh !== undefined) {
    if (hh !== "07" || mm !== "00" || (ss !== undefined && ss !== "00")) {
      throw new Error("scheduled slot is fixed at 07:00 JST; pass the date only or 07:00:00+09:00");
    }
  }
  return `${y}-${mo}-${d}T07:00:00+09:00`;
}
