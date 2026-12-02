import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import axios from "axios";
import Attendance from "./Attendance";

jest.mock("axios");
jest.mock("react-hot-toast", () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn() } }));
let mockPicker = null;
jest.mock("react-datepicker", () => (props) => { mockPicker = props; return <div className="picker">{props.children}</div>; });
jest.mock("lucide-react", () => new Proxy({ __esModule: true }, { get: (target, name) => (name in target ? target[name] : () => null) }));
jest.mock("react-datepicker/dist/react-datepicker.css", () => ({}), { virtual: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d; };
const section = { _id: "sec1", section: "A", courseId: { _id: "c1", code: "CS101", name: "Programming" } };
const students = [{ id: "st1", rollNumber: "2622-1", name: "Ali" }];

let container; let root;
const wait = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const mount = async (days) => {
  sessionStorage.setItem("token", "t");
  sessionStorage.setItem("user", JSON.stringify({ teacherId: "teacher1", name: "Dr. A" }));
  axios.get.mockImplementation(async (url) => {
    if (url.includes("/api/closed-days")) { if (days === "fail") throw new Error("404"); return { data: { days } }; }
    if (url.includes("/api/sections/getSections/")) return { data: [section] };
    if (url.includes("/api/academic-years/current")) return { data: { _id: "t1", status: "active", semesterType: "Fall", year: 2026 } };
    if (url.includes("/students")) return { data: students };
    if (url.includes("/api/teachers/attendance")) return { data: { attendance: [] } };
    return { data: [] };
  });
  container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container);
  await act(async () => { root.render(<Attendance />); });
  await wait(50);
};
afterEach(() => { act(() => root.unmount()); container.remove(); sessionStorage.clear(); jest.clearAllMocks(); });
const holiday = (start, end = start) => ({ _id: "h", type: "holiday", name: "Pakistan Day", startDate: key(start), endDate: key(end) });

test("when today is closed there is a notice and no way to mark or save", async () => {
  await mount([holiday(new Date())]);
  expect(container.textContent).toContain("Today is a holiday: Pakistan Day. Attendance can't be marked.");
  expect(container.querySelector(".save-btn")).toBeNull();
  expect(container.querySelector(".students-table")).toBeNull();
  expect(container.querySelector(".slotbar")).toBeNull();
  expect(container.querySelector(".btn-quick")).toBeNull();
  expect(mockPicker.filterDate(ago(1))).toBe(true);      // earlier days can still be picked
});

test("a closed past date cannot be picked, from its first day to its last", async () => {
  await mount([holiday(ago(5), ago(3))]);
  expect([6, 5, 4, 3, 2].map((n) => mockPicker.filterDate(ago(n)))).toEqual([true, false, false, false, true]);
  expect(mockPicker.dayClassName(ago(4))).toContain("att-closed");
  expect(container.querySelector(".save-btn")).not.toBeNull();
});

test("if the list of closed days cannot be loaded the register works as before", async () => {
  await mount("fail");
  expect(container.querySelector(".save-btn")).not.toBeNull();
  expect(mockPicker.filterDate(ago(1))).toBe(true);
  expect(container.textContent).not.toContain("can't be marked");
});

const period = (_id, name, startDate, endDate = startDate, type = "holiday") => ({ _id, type, name, startDate, endDate });
const year = [period("iq", "Allama Iqbal Day", "2020-11-09"), period("ex", "Finals", "2020-11-28", "2020-12-04", "exam"), period("qd", "Quaid Day", "2020-12-25")];
const show = (y, m) => act(async () => { mockPicker.onMonthChange(new Date(y, m, 1)); });
const listed = () => [...container.querySelectorAll(".att-closed-list li")].map((li) => li.textContent);

test("under the calendar only the month on screen is listed, soonest first", async () => {
  await mount(year);
  await show(2020, 10);
  expect(listed()).toEqual(["Allama Iqbal Day9 Nov · Holiday", "Finals28 Nov – 4 Dec · Exam day"]);
  await show(2020, 11);
  expect(listed()).toEqual(["Finals28 Nov – 4 Dec · Exam day", "Quaid Day25 Dec · Holiday"]);     // a period over two months is in both
});

test("a month with nothing in it shows no list", async () => {
  await mount(year);
  await show(2020, 9);
  expect(container.querySelector(".att-closed-list")).toBeNull();
});

test("opening the calendar again goes back to the chosen date's month", async () => {
  await mount([period("now", "Today off", key(ago(0))), ...year]);
  await show(2020, 10);
  await act(async () => { mockPicker.onCalendarOpen(); });
  expect(listed()).toHaveLength(1);
  expect(listed()[0]).toContain("Today off");
});
