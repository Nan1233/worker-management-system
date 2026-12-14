// Production calendar dates are Vietnam dates, independent of browser timezone.
const formatter = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"});
export function productionToday(now = new Date()): string {
  const parts = formatter.formatToParts(now);
  const value = (type: string) => parts.find(p => p.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export function productionMonthRange(month: number, year: number, now = new Date()) {
  const prefix = `${year}-${String(month).padStart(2,"0")}`;
  const last = `${prefix}-${String(new Date(Date.UTC(year,month,0)).getUTCDate()).padStart(2,"0")}`;
  const today = productionToday(now);
  // Future months remain valid empty reporting periods, rather than reversed ranges.
  const from = prefix+"-01";
  return {from,to:from>today?last:last>today?today:last};
}
