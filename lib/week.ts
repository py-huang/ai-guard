/** Monday 00:00 through Sunday 23:59:59.999 in the local timezone. */
export function weekContaining(timestamp: number) {
  const start = new Date(timestamp);
  start.setHours(0, 0, 0, 0);
  const daysSinceMonday = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - daysSinceMonday);

  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);

  return {
    startAt: start.getTime(),
    endAt: end.getTime(),
    label: `${start.getMonth() + 1}/${start.getDate()}–${end.getMonth() + 1}/${end.getDate()}`,
  };
}

export function currentWeek() {
  return weekContaining(Date.now());
}

export function inWeek(timestamp: number, week: { startAt: number; endAt: number }) {
  return timestamp >= week.startAt && timestamp <= week.endAt;
}
