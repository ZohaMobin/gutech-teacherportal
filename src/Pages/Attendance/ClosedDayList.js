import React from "react";
import { TYPE_LABEL, todayKey } from "../../utils/closedDays";

const shortDay = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const span = ({ startDate, endDate }) => (startDate === endDate ? shortDay(startDate) : `${shortDay(startDate)} – ${shortDay(endDate)}`);

// Under the calendar: why dates of the month on screen are crossed out. Readable on a phone, where there is no hover.
const ClosedDayList = ({ days, month }) => {
  const first = todayKey(new Date(month.getFullYear(), month.getMonth(), 1));
  const last = todayKey(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const shown = days.filter((day) => day.startDate <= last && day.endDate >= first).sort((a, b) => a.startDate.localeCompare(b.startDate));
  if (shown.length === 0) return null;
  return (
    <ul className="att-closed-list">
      {shown.map((day) => (
        <li key={day._id}>
          <strong>{day.name}</strong>
          <small>{span(day)} · {TYPE_LABEL[day.type]}</small>
        </li>
      ))}
    </ul>
  );
};

export default ClosedDayList;
