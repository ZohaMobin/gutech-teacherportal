import React, { useState, useEffect, useRef } from "react";
import axios from "axios";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import * as XLSX from "xlsx";
import { Download } from "lucide-react";
import toast from "react-hot-toast";
import Loading, { BusyLabel, Skeleton } from "../../Components/Loading/Loading";
import { RosterSkeleton } from "../../Components/Loading/Skeletons";
import { useConfirm } from "../../Components/ConfirmDialog/ConfirmDialog";
import SectionLabel from "../../Components/SectionLabel/SectionLabel";
import "./Attendance.css";
import AttendanceTabs from "./AttendanceTabs";
import LowAttendance from "./LowAttendance";
import useLowAttendance from "./useLowAttendance";
import useClosedDays from "../../utils/useClosedDays";
import { closedOn, describeDay, noticeFor, periodLabel, todayKey } from "../../utils/closedDays";
import { isNetworkError, NETWORK_MESSAGE } from "../../utils/apiMessage";
import ErrorState, { InlineAlert } from "../../Components/ErrorState/ErrorState";

// The dashboard can open a page on a particular section; the hint is read once and cleared.
const takeSectionHint = (sections) => {
  try {
    const id = sessionStorage.getItem("dashboard:section");
    sessionStorage.removeItem("dashboard:section");
    return (id && sections.find((section) => String(section._id) === id)) || null;
  } catch { return null; }
};

const signedInName = () => {
  try { return JSON.parse(sessionStorage.getItem("user"))?.name || "Teacher"; } catch { return "Teacher"; }
};

const Attendance = () => {
  const [confirm, confirmDialog] = useConfirm();
  const apiUrl = process.env.REACT_APP_BACKEND_URL;
  const closed = useClosedDays(apiUrl);

  // State management
  const [sections, setSections] = useState([]);
  const [activeSection, setActiveSection] = useState(null);
  const [students, setStudents] = useState([]);
  const [attendanceData, setAttendanceData] = useState({});
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedSlotNumber, setSelectedSlotNumber] = useState(1);
  const [slotDurationMinutes, setSlotDurationMinutes] = useState(75);
  const [slotsForSelectedDate, setSlotsForSelectedDate] = useState([]);
  const [localSlotNumbers, setLocalSlotNumbers] = useState([]);
  const [copyFromSlotNumber, setCopyFromSlotNumber] = useState("");
  const [markedDates, setMarkedDates] = useState([]);
  const [loading, setLoading] = useState(false);
  // True from the first moment until the sections are known: the term is asked first, then the sections, so without this the page
  // claimed "no enrolled sections" while its very first request was still on its way.
  const [booting, setBooting] = useState(true);
  const [dateLoading, setDateLoading] = useState(false);
  const dateRequestRef = useRef(0);
  const rosterLoading = dateLoading && !loading;
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [slotBusy, setSlotBusy] = useState("");   // "copy" | "delete" | "export": a slot action or the export is running
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const mainRef = useRef(null);
  const toolbarRef = useRef(null);
  const [statusFilter, setStatusFilter] = useState("");   // "" = everyone, else present | absent | late | unmarked
  const [activeAcademicTerm, setActiveAcademicTerm] = useState(null);
  const [showSlotOptions, setShowSlotOptions] = useState(false);

  // A message is about the last thing done. It goes when the person moves on (another section, date or slot), after a few
  // seconds, or when they dismiss it.
  useEffect(() => { setError(null); }, [activeSection?._id, selectedDate, selectedSlotNumber]);
  useEffect(() => {
    if (!error) return undefined;
    const timer = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(timer);
  }, [error]);

  // Get auth token from session storage
  const getAuthToken = () => {
    return sessionStorage.getItem("token");
  };

  const requestHeaders = () => ({
    Authorization: `Bearer ${getAuthToken()}`,
  });

  const termParams = () => (activeAcademicTerm?._id ? { academicYearId: activeAcademicTerm._id } : {});

  // Get teacher ID from session storage
  const getTeacherId = () => {
    const userData = sessionStorage.getItem("user");
    const token = sessionStorage.getItem("token");

    if (!userData || !token) {
      console.error("Missing user data or token in session");
      return null;
    }

    try {
      const user = JSON.parse(userData);
      if (!user || !user.teacherId) {
        console.error("Invalid user data structure:", user);
        return null;
      }
      return user.teacherId;
    } catch (e) {
      console.error("Error parsing user data:", e);
      return null;
    }
  };

  // Error handler
  const handleApiError = (error) => {
    if (error.response?.data?.code === "CLOSED_DAY") closed.reload();     // a day added after this page was opened
    if (error.response) {
      const message = error.response.data?.message || "An error occurred";
      toast.error(message);
      setError(message);
    } else if (isNetworkError(error)) {
      setError(NETWORK_MESSAGE);   // the banner (or the page's error state) says it once; a toast on top would repeat it
    } else {
      toast.error("An unexpected error occurred. Please try again.");
      setError("An unexpected error occurred. Please try again.");
    }
    console.error("API Error:", error);
  };

  const getDateKey = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  // Fetch sections for the teacher
  const fetchSections = async () => {
    setLoading(true);
    setError(null);

    try {
      const teacherId = getTeacherId();
      if (!teacherId) {
        setError("Teacher ID not found. Please log in again.");
        setLoading(false);
        return;
      }

      const response = await axios.get(`${apiUrl}/api/sections/getSections/${teacherId}`, {
        params: termParams(),
        headers: {
          Authorization: `Bearer ${getAuthToken()}`,
        },
      });

      if (response.data) {
        setSections(response.data);
        if (response.data.length === 0) {
          setActiveSection(null);
          setStudents([]);
          setAttendanceData({});
        }

        // Set the first section as active if available
        if (response.data.length > 0 && !activeSection) {
          const firstSection = takeSectionHint(response.data) || response.data[0];
          setActiveSection(firstSection);
          fetchStudents(firstSection._id, firstSection);
        }
      }
    } catch (error) {
      handleApiError(error);
    } finally {
      setLoading(false);
      setBooting(false);
    }
  };

  const fetchActiveAcademicTerm = async () => {
    try {
      const response = await axios.get(`${apiUrl}/api/academic-years/current`, {
        headers: requestHeaders(),
      });
      setActiveAcademicTerm(response.data);
      if (!response.data?._id) setBooting(false);          // no term to load sections for: nothing more is coming
    } catch (error) {
      handleApiError(error);
      setActiveAcademicTerm(null);
      setBooting(false);
    }
  };

  // Fetch students for a section
  const fetchStudents = async (sectionId, section = null) => {
    if (!sectionId) return;

    setLoading(true);
    setError(null);
    // Clear attendance data and students when starting to fetch new section
    setAttendanceData({});
    setStudents([]);

    try {
      const response = await axios.get(`${apiUrl}/api/teacher-marks/section/${sectionId}/students`, {
        params: termParams(),
        headers: requestHeaders(),
      });

      // Use the passed section parameter or fall back to activeSection
      const currentSection = section || activeSection;

      if (response.data) {
        // Handle empty array from API - no students enrolled
        if (Array.isArray(response.data) && response.data.length === 0) {
          setStudents([]);
          // Still fetch marked dates even if no students
          if (currentSection) {
            const sectionId = currentSection._id || currentSection.id;
            if (sectionId) {
              fetchMarkedDates(sectionId);
            }
          }
        } else {
          setStudents(response.data);

          // Fetch existing attendance for the selected date and marked dates
          if (currentSection) {
            const sectionId = currentSection._id || currentSection.id;
            if (sectionId) {
              // Fetch marked dates first
              fetchMarkedDates(sectionId);
              // Then fetch attendance for the selected date and slot
              loadDateAttendance(sectionId, selectedDate, selectedSlotNumber);
            }
          }
        }

        setHasUnsavedChanges(false);
      } else {
        // If response.data is null or undefined, set empty array
        setStudents([]);
      }
    } catch (error) {
      handleApiError(error);
      // Ensure students and attendance are cleared on error
      setStudents([]);
      setAttendanceData({});
    } finally {
      setLoading(false);
    }
  };

  // Fetch marked dates for calendar highlighting
  const fetchMarkedDates = async (sectionId) => {
    if (!sectionId) return;

    try {
      const response = await axios.get(`${apiUrl}/api/teachers/attendance`, {
        params: {
          sectionId,
          ...termParams(),
        },
        headers: requestHeaders(),
      });

      if (response.data && response.data.attendance && Array.isArray(response.data.attendance)) {
        // Extract unique dates from attendance records
        const dates = new Set();
        response.data.attendance.forEach((sectionData) => {
          if (sectionData.dates) {
            Object.keys(sectionData.dates).forEach((dateStr) => {
              // Handle both YYYY-MM-DD format and ISO format (YYYY-MM-DDTHH:mm:ss.sssZ)
              let formattedDate = dateStr;
              
              // If date is in ISO format, extract just the date part
              if (dateStr && dateStr.includes('T')) {
                formattedDate = dateStr.split('T')[0];
              }
              
              // Ensure date is in YYYY-MM-DD format
              if (formattedDate && formattedDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
                dates.add(formattedDate);
              }
            });
          }
        });

        // Dates are now in YYYY-MM-DD format
        const datesArray = Array.from(dates).sort();
        setMarkedDates(datesArray);
      } else {
        setMarkedDates([]);
      }
    } catch (error) {
      console.error("Error fetching marked dates:", error);
    }
  };

  // Fetch all slots for a specific date and prefill the selected slot
  const loadDateAttendance = async (sectionId, date, preferredSlot = selectedSlotNumber) => {
    if (!sectionId || !date) {
      setAttendanceData({});
      setSlotsForSelectedDate([]);
      return;
    }

    const requestId = ++dateRequestRef.current;
    setDateLoading(true);
    try {
      const dateStr = getDateKey(date);
      const response = await axios.get(`${apiUrl}/api/teachers/attendance`, {
        params: {
          sectionId,
          date: dateStr,
          ...termParams(),
        },
        headers: requestHeaders(),
      });
      // A newer date was picked while this was in flight: drop the stale answer.
      if (requestId !== dateRequestRef.current) return;

      if (response.data && response.data.attendance && Array.isArray(response.data.attendance)) {
        const sectionData = response.data.attendance.find((item) => {
          const itemSectionId = item.sectionId?.toString() || item.sectionId;
          const searchSectionId = sectionId?.toString() || sectionId;
          return itemSectionId === searchSectionId;
        });

        const dateEntry = sectionData?.dates?.[dateStr];
        const availableSlots = dateEntry?.slots || [];
        setSlotsForSelectedDate(availableSlots);
        setLocalSlotNumbers(availableSlots.map((slot) => slot.slotNumber));

        if (availableSlots.length > 0) {
          const normalizedPreferred = Number(preferredSlot) || 1;
          const activeSlot = availableSlots.find((slot) => slot.slotNumber === normalizedPreferred) || availableSlots[0];
          const attendanceMap = {};
          activeSlot.students.forEach((record) => {
            const studentId = record.studentId?.toString() || record.studentId;
            if (studentId) attendanceMap[studentId.toString()] = record.status;
          });
          setSelectedSlotNumber(activeSlot.slotNumber);
          setSlotDurationMinutes(activeSlot.durationMinutes || 75);
          setAttendanceData(attendanceMap);
        } else if (dateEntry?.students) {
          // Backward compatibility for old API payload
          const attendanceMap = {};
          dateEntry.students.forEach((record) => {
            const studentId = record.studentId?.toString() || record.studentId;
            if (studentId) attendanceMap[studentId.toString()] = record.status;
          });
          setSelectedSlotNumber(Number(preferredSlot) || 1);
          setSlotDurationMinutes(75);
          setAttendanceData(attendanceMap);
          setLocalSlotNumbers([1]);
        } else {
          setAttendanceData({});
          setSlotDurationMinutes(75);
          setLocalSlotNumbers([]);
        }
        setHasUnsavedChanges(false);
      } else {
        setAttendanceData({});
        setSlotsForSelectedDate([]);
        setSlotDurationMinutes(75);
        setLocalSlotNumbers([]);
        setHasUnsavedChanges(false);
      }
    } catch (error) {
      if (requestId !== dateRequestRef.current) return;
      console.error("Error fetching existing attendance:", error);
      setAttendanceData({});
      setSlotsForSelectedDate([]);
      setLocalSlotNumbers([]);
      setHasUnsavedChanges(false);
    } finally {
      if (requestId === dateRequestRef.current) setDateLoading(false);
    }
  };

  // Handle section change
  const handleSectionChange = (section) => {
    setActiveSection(section);
    setSearchQuery("");
    setStudents([]); // Clear students list
    setAttendanceData({}); // Clear attendance data
    setHasUnsavedChanges(false);
    setMarkedDates([]); // Clear marked dates when switching sections
    setSelectedSlotNumber(1);
    setSlotDurationMinutes(75);
    setSlotsForSelectedDate([]);
    setLocalSlotNumbers([]);
    setError(null); // Clear any errors
    // Pass the section directly to fetchStudents to avoid stale state issue
    fetchStudents(section._id, section);
  };

  // Handle date change
  const handleDateChange = (date) => {
    setSelectedDate(date);
    setAttendanceData({});
    setHasUnsavedChanges(false);
    setSelectedSlotNumber(1);
    setSlotDurationMinutes(75);
    setSlotsForSelectedDate([]);
    setLocalSlotNumbers([]);

    if (activeSection) {
      const sectionId = activeSection._id || activeSection.id;
      if (sectionId) {
        loadDateAttendance(sectionId, date, 1);
      }
    }
  };

  const handleSlotChange = (slotNumber) => {
    const targetSlot = slotsForSelectedDate.find((slot) => slot.slotNumber === slotNumber);
    const attendanceMap = {};
    if (targetSlot) {
      targetSlot.students.forEach((record) => {
        const studentId = record.studentId?.toString() || record.studentId;
        if (studentId) attendanceMap[studentId.toString()] = record.status;
      });
      setSlotDurationMinutes(targetSlot.durationMinutes || 75);
    } else {
      setSlotDurationMinutes(75);
    }
    setSelectedSlotNumber(slotNumber);
    setAttendanceData(attendanceMap);
    setHasUnsavedChanges(false);
  };

  const addNewSlot = () => {
    const allKnownSlots = [
      ...slotsForSelectedDate.map((slot) => slot.slotNumber),
      ...localSlotNumbers,
      selectedSlotNumber,
    ];
    const nextSlot = allKnownSlots.length > 0 ? Math.max(...allKnownSlots) + 1 : 1;
    setSelectedSlotNumber(nextSlot);
    setSlotDurationMinutes(75);
    setAttendanceData({});
    setHasUnsavedChanges(false);
    setLocalSlotNumbers((prev) =>
      Array.from(new Set([...prev, selectedSlotNumber, nextSlot])).sort((a, b) => a - b)
    );
  };

  const deleteSelectedSlotWork = async () => {
    if (!activeSection) return;
    const sectionId = activeSection._id || activeSection.id;
    const courseId = activeSection.courseId?._id || activeSection.courseId?.id || activeSection.courseId;
    const dateStr = getDateKey(selectedDate);

    const isSavedSlot = slotsForSelectedDate.some((s) => s.slotNumber === selectedSlotNumber);
    const confirmText = isSavedSlot
      ? `Delete Slot ${selectedSlotNumber} for ${dateStr}? This will remove saved attendance records for this slot.`
      : `Remove Slot ${selectedSlotNumber}? (Not saved yet)`;

    const ok = await confirm({ title: isSavedSlot ? "Delete slot?" : "Remove slot?", message: confirmText, confirmText: isSavedSlot ? "Delete" : "Remove", danger: true });
    if (!ok) return;

    // Unsaved: just remove locally
    if (!isSavedSlot) {
      setLocalSlotNumbers((prev) => prev.filter((n) => n !== selectedSlotNumber));
      const remaining = slotNumbersForDisplay.filter((n) => n !== selectedSlotNumber);
      const next = remaining.length > 0 ? remaining[0] : 1;
      setSelectedSlotNumber(next);
      setSlotDurationMinutes(75);
      setAttendanceData({});
      setHasUnsavedChanges(false);
      return;
    }

    try {
      await axios.delete(
        `${apiUrl}/api/teachers/attendance`,
        {
          params: {
            sectionId,
            courseId,
            date: dateStr,
            slotNumber: selectedSlotNumber,
          },
          headers: requestHeaders(),
        }
      );
      toast.success(`Slot ${selectedSlotNumber} deleted`);
      loadDateAttendance(sectionId, selectedDate, 1);
    } catch (error) {
      handleApiError(error);
    }
  };

  const copyAttendanceFromSlotWork = async () => {
    if (!activeSection || !copyFromSlotNumber) return;

    const sourceSlot = Number(copyFromSlotNumber);
    if (sourceSlot === selectedSlotNumber) {
      toast.error("Source and destination slot cannot be the same");
      return;
    }

    const destinationSavedSlot = slotsForSelectedDate.find((slot) => slot.slotNumber === selectedSlotNumber);
    const destinationHasMarks = Boolean(destinationSavedSlot && destinationSavedSlot.students?.length > 0) || Object.keys(attendanceData).length > 0;

    if (destinationHasMarks) {
      const ok = await confirm({ title: "Replace attendance?", message: `Slot ${selectedSlotNumber} already has attendance. Copying will replace it. Continue?`, confirmText: "Replace", danger: true });
      if (!ok) return;
    }

    try {
      const sectionId = activeSection._id || activeSection.id;
      const courseId = activeSection.courseId?._id || activeSection.courseId?.id || activeSection.courseId;

      await axios.post(
        `${apiUrl}/api/teachers/attendance/copy-slot`,
        {
          sectionId,
          courseId,
          date: getDateKey(selectedDate),
          sourceSlotNumber: sourceSlot,
          destinationSlotNumber: selectedSlotNumber,
          durationMinutes: slotDurationMinutes,
        },
        {
          headers: {
            Authorization: `Bearer ${getAuthToken()}`,
            "Content-Type": "application/json",
          },
        }
      );

      toast.success(`Copied Slot ${sourceSlot} to Slot ${selectedSlotNumber}`);
      await loadDateAttendance(sectionId, selectedDate, selectedSlotNumber);
      setHasUnsavedChanges(false);
    } catch (error) {
      handleApiError(error);
    }
  };

  // Handle attendance status change
  const handleAttendanceChange = (studentId, status) => {
    setAttendanceData((prev) => {
      const newData = { ...prev };
      // Normalize student ID to string for consistent comparison
      const normalizedId = studentId?.toString() || studentId;
      // Toggle if same status, otherwise set new status
      if (newData[normalizedId] === status) {
        delete newData[normalizedId];
      } else {
        newData[normalizedId] = status;
      }
      return newData;
    });
    setHasUnsavedChanges(true);
  };

  // Save attendance
  const saveAttendance = async () => {
    if (!activeSection) {
      toast.error("Please select a section first");
      return;
    }

    if (students.length === 0) {
      toast.error("No students found for this section");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      // Only include students that have been explicitly marked
      const attendanceDataArray = students
        .map((student) => {
          // Normalize student ID to string for consistent comparison
          const studentId = student.id?.toString() || student.id;
          const status = attendanceData[studentId] || attendanceData[student.id];

          // Only include if student has been marked (has a status)
          if (status) {
            return {
              studentId: studentId,
              status: status,
            };
          }
          return null;
        })
        .filter((item) => item !== null); // Remove null entries (unmarked students)

      const dateStr = getDateKey(selectedDate);
      const sectionId = activeSection._id || activeSection.id;
      const courseId = activeSection.courseId?._id || activeSection.courseId?.id || activeSection.courseId;

      // Nobody marked. If this slot was saved before (e.g. attendance taken on the wrong day, then "Clear all"), saving
      // means removing it; otherwise there is simply nothing to save.
      if (attendanceDataArray.length === 0) {
        const isSavedSlot = slotsForSelectedDate.some((slot) => slot.slotNumber === selectedSlotNumber);
        if (!isSavedSlot) {
          toast.error("Mark at least one student first. There's nothing to save for this slot yet.");
          setSaving(false);
          return;
        }
        const ok = await confirm({ title: "Remove saved attendance?", message: `You've cleared everyone. Remove the saved attendance for Slot ${selectedSlotNumber} on ${dateStr}? Students will show as not marked for that slot.`, confirmText: "Remove", danger: true });
        if (!ok) {
          setSaving(false);
          return;
        }
        await axios.delete(`${apiUrl}/api/teachers/attendance`, {
          params: { sectionId, courseId, date: dateStr, slotNumber: selectedSlotNumber },
          headers: requestHeaders(),
        });
        toast.success(`Attendance for Slot ${selectedSlotNumber} on ${dateStr} removed`);
        setHasUnsavedChanges(false);
        fetchMarkedDates(sectionId);
        loadDateAttendance(sectionId, selectedDate, 1);
        return;
      }

      const response = await axios.post(
        `${apiUrl}/api/teachers/attendance`,
        {
          sectionId: sectionId,
          courseId: courseId,
          date: dateStr,
          slotNumber: selectedSlotNumber,
          durationMinutes: slotDurationMinutes,
          attendanceData: attendanceDataArray,
        },
        {
          headers: {
            Authorization: `Bearer ${getAuthToken()}`,
            "Content-Type": "application/json",
          },
        }
      );

      if (response.data) {
        toast.success("Attendance saved successfully!");
        setHasUnsavedChanges(false);

        // Add the current date to marked dates if not already there
        const formattedDate = getDateKey(selectedDate);

        if (!markedDates.includes(formattedDate)) {
          setMarkedDates((prev) => [...prev, formattedDate]);
        }

        // Refresh marked dates from server to get all marked dates
        const sectionId = activeSection._id || activeSection.id;
        if (sectionId) {
          fetchMarkedDates(sectionId);
          loadDateAttendance(sectionId, selectedDate, selectedSlotNumber);
        }
      }
    } catch (error) {
      handleApiError(error);
    } finally {
      setSaving(false);
    }
  };

  // Quick actions
  const markAllPresent = () => {
    const newData = {};
    students.forEach((student) => {
      const studentId = student.id?.toString() || student.id;
      newData[studentId] = "present";
    });
    setAttendanceData(newData);
    setHasUnsavedChanges(true);
  };

  const markAllAbsent = () => {
    const newData = {};
    students.forEach((student) => {
      const studentId = student.id?.toString() || student.id;
      newData[studentId] = "absent";
    });
    setAttendanceData(newData);
    setHasUnsavedChanges(true);
  };

  const clearAll = () => {
    setAttendanceData({});
    setHasUnsavedChanges(true);
  };

  // Export to CSV
  const exportToCSVWork = async () => {
    if (!activeSection || students.length === 0) {
      toast.error("No attendance data to export");
      return;
    }

    try {
      // Fetch all attendance records for this course to get date range
      const sectionId = activeSection._id || activeSection.id;
      const attendanceResponse = await axios.get(`${apiUrl}/api/teachers/attendance`, {
        params: {
          sectionId,
          ...termParams(),
        },
        headers: requestHeaders(),
      });

      if (!attendanceResponse.data || !attendanceResponse.data.attendance) {
        toast.error("No attendance data found to export");
        return;
      }

      const attendanceArray = attendanceResponse.data.attendance;
      const sectionData = attendanceArray.find((item) => item.sectionId === sectionId || item.sectionId?.toString() === sectionId.toString());

      if (!sectionData || !sectionData.dates) {
        toast.error("No attendance data found to export");
        return;
      }

      // Get all date-slot keys
      const allDateSlots = [];
      Object.keys(sectionData.dates)
        .sort()
        .forEach((dateKey) => {
          const dateEntry = sectionData.dates[dateKey];
          if (dateEntry?.slots && Array.isArray(dateEntry.slots)) {
            dateEntry.slots
              .slice()
              .sort((a, b) => a.slotNumber - b.slotNumber)
              .forEach((slot) => {
                allDateSlots.push({
                  key: `${dateKey}__slot-${slot.slotNumber}`,
                  date: dateKey,
                  slotNumber: slot.slotNumber,
                  students: slot.students || [],
                });
              });
          } else if (dateEntry?.students) {
            allDateSlots.push({
              key: `${dateKey}__slot-1`,
              date: dateKey,
              slotNumber: 1,
              students: dateEntry.students || [],
            });
          }
        });

      // Prepare data for CSV
      const csvData = [];

      // Header row: Student Info + Date/Slot columns
      const header = ["Roll Number", "Name", ...allDateSlots.map((entry) => `${entry.date} (S${entry.slotNumber})`)];
      csvData.push(header);

      // Data rows: Student info + attendance for each date
      students.forEach((student) => {
        const studentId = student.id?.toString() || student.id;
        const row = [
          student.rollNumber || "",
          student.name || "",
          ...allDateSlots.map((dateSlot) => {
            const dateRecords = dateSlot.students || [];
            const record = dateRecords.find((r) => {
              const rStudentId = r.studentId?.toString() || r.studentId;
              return rStudentId === studentId;
            });

            if (record) {
              const status = record.status;
              if (status === "present") return "P";
              if (status === "absent") return "A";
              if (status === "late") return "L";
            }
            return "";
          }),
        ];
        csvData.push(row);
      });

      // Create worksheet
      const ws = XLSX.utils.aoa_to_sheet(csvData);

      // Set column widths
      const colWidths = [
        { wch: 15 }, // Roll Number
        { wch: 30 }, // Name
        ...allDateSlots.map(() => ({ wch: 14 })), // Date/Slot columns
      ];
      ws["!cols"] = colWidths;

      // Create workbook
      const wb = XLSX.utils.book_new();
      const courseName = activeSection.courseId?.name || "Course";
      const courseCode = activeSection.courseId?.code || "";
      XLSX.utils.book_append_sheet(wb, ws, "Attendance");

      // Generate filename
      const filename = `Attendance_${courseCode}_${courseName}_${new Date().toISOString().split("T")[0]}.xlsx`;

      // Download
      XLSX.writeFile(wb, filename);
      toast.success("Attendance exported successfully!");
    } catch (error) {
      console.error("Error exporting CSV:", error);
      toast.error("Failed to export attendance. Please try again.");
    }
  };

  // Get attendance statistics
  const getAttendanceStats = () => {
    const total = students.length;
    const present = Object.values(attendanceData).filter((status) => status === "present").length;
    const absent = Object.values(attendanceData).filter((status) => status === "absent").length;
    const late = Object.values(attendanceData).filter((status) => status === "late").length;
    const unmarked = total - present - absent - late;

    return { total, present, absent, late, unmarked };
  };

  // Slot actions and the export talk to the server: while one runs its button is disabled and says so, and the others wait.
  const runSlotAction = async (kind, work) => {
    if (slotBusy) return;
    setSlotBusy(kind);
    try { await work(); } finally { setSlotBusy(""); }
  };
  const deleteSelectedSlot = () => runSlotAction("delete", deleteSelectedSlotWork);
  const copyAttendanceFromSlot = () => runSlotAction("copy", copyAttendanceFromSlotWork);
  const exportToCSV = () => runSlotAction("export", exportToCSVWork);

  // Filter students by search query and, when one of the counts is chosen, by how they are marked
  const statusOf = (student) => attendanceData[student.id] || attendanceData[student.id?.toString()] || "unmarked";
  const filteredStudents = students.filter(
    (student) =>
      (student.name.toLowerCase().includes(searchQuery.toLowerCase()) || student.rollNumber.toLowerCase().includes(searchQuery.toLowerCase())) &&
      (!statusFilter || statusOf(student) === statusFilter)
  );

  // The table header pins itself just under the toolbar, whatever height the toolbar has (it wraps on narrow screens).
  const hasToolbar = Boolean(activeSection);
  useEffect(() => {
    const main = mainRef.current;
    const toolbar = toolbarRef.current;
    if (!main || !toolbar) return undefined;
    const pin = () => main.style.setProperty("--roster-toolbar-h", `${toolbar.offsetHeight}px`);
    pin();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(pin);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [hasToolbar]);

  // Highlight marked dates in calendar
  const dayClassName = (date) => {
    if (date && closedOn(closed.days, getDateKey(date))) return "att-closed";
    if (!date || !markedDates || markedDates.length === 0) {
      return "";
    }

    // Format date as YYYY-MM-DD
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    const dateStr = `${year}-${month}-${day}`;

    // Check if this date is in markedDates array
    const isMarked = markedDates.some((markedDate) => {
      // Handle both string and Date object formats
      const markedDateStr = typeof markedDate === "string" ? markedDate : markedDate.toISOString().split("T")[0];
      return markedDateStr === dateStr;
    });

    if (isMarked) {
      return "marked-date";
    }
    return "";
  };

  // Initialize
  useEffect(() => {
    fetchActiveAcademicTerm();
  }, []);

  useEffect(() => {
    if (activeAcademicTerm?._id) {
      fetchSections();
    }
  }, [activeAcademicTerm?._id]);

  // Fetch attendance when section or date changes
  useEffect(() => {
    if (activeSection && students.length > 0) {
      const sectionId = activeSection._id || activeSection.id;
      if (sectionId) {
        setAttendanceData({});
        loadDateAttendance(sectionId, selectedDate, selectedSlotNumber);
      }
    } else if (activeSection && students.length === 0) {
      // If no students, clear attendance data
      setAttendanceData({});
    }
  }, [activeSection?._id, activeSection?.id, selectedDate, students.length]);

  const stats = getAttendanceStats();
  const closedToday = closedOn(closed.days, getDateKey(selectedDate));
  // Shown under the calendar, so the reason for a greyed date can be read on a phone too.
  const recentClosed = closed.days.filter((day) => day.startDate <= todayKey()).slice(-3).reverse();

  const slotNumbersForDisplay = Array.from(
    new Set([
      ...slotsForSelectedDate.map((slot) => slot.slotNumber),
      ...localSlotNumbers,
      selectedSlotNumber,
    ])
  ).sort((a, b) => a - b);
  const availableSourceSlots = slotNumbersForDisplay.filter((slotNumber) => slotNumber !== selectedSlotNumber);
  const slotNumbersKey = slotNumbersForDisplay.join(",");

  useEffect(() => {
    if (availableSourceSlots.length === 0) {
      if (copyFromSlotNumber !== "") setCopyFromSlotNumber("");
      return;
    }
    const current = Number(copyFromSlotNumber);
    if (!current || !availableSourceSlots.includes(current)) {
      setCopyFromSlotNumber(String(availableSourceSlots[0]));
    }
  }, [selectedSlotNumber, slotNumbersKey, copyFromSlotNumber]);

  // Loaded with the page, so the tab can say how many students are on it; asked again each time the tab is opened,
  // so attendance just saved is counted.
  const [tab, setTab] = useState("register");
  const low = useLowAttendance(`${apiUrl}/api/teachers/attendance/low`);
  const lowCount = low.loading || low.error ? null : new Set(low.rows.map((r) => r.studentId)).size;
  const openTab = (next) => { setTab(next); if (next === "low") low.reload(); };

  return (
    <div className="attendance-container">
      <div className="attendance-header">
        <div className="header-content">
          <h1>Attendance</h1>
          <p>{tab === "low" ? "Your students below the 75% minimum" : "Mark and manage student attendance"}{activeAcademicTerm ? ` - ${activeAcademicTerm.displayName || `${activeAcademicTerm.semesterType} ${activeAcademicTerm.year}`}` : ""}</p>
        </div>
        {tab === "register" && activeSection && attendanceData && Object.keys(attendanceData).length > 0 && (
          <button className="export-btn" onClick={exportToCSV} disabled={Boolean(slotBusy)}>
            <Download size={18} />
            <BusyLabel busy={slotBusy === "export"} busyText="Exporting…" idle="Export to Excel" />
          </button>
        )}
      </div>

      <AttendanceTabs tab={tab} onChange={openTab} count={lowCount} />

      {tab === "low" && (
        <LowAttendance
          variant="teacher"
          rows={low.rows}
          loading={low.loading}
          error={low.error}
          onRetry={low.reload}
          termName={low.term?.displayName || ""}
          generatedBy={signedInName()}
        />
      )}

      {/* The register stays mounted while the other tab is open, so marks not yet saved are kept. */}
      <div hidden={tab !== "register"}>
      <InlineAlert message={sections.length > 0 || loading || booting ? error : null} onDismiss={() => setError(null)} />

      <div className="attendance-content">
        {/* Sidebar - Section Selection */}
        <div className="attendance-sidebar">
          <div className="section-selector">
            <h3>Select Section</h3>
            {(loading || booting) && sections.length === 0 ? (
              <Loading variant="list" rows={4} label="Loading sections" />
            ) : sections.length === 0 ? (
              error ? null : <div className="empty-text">No enrolled sections for the active semester</div>
            ) : (
              <div className="section-list">
                {sections.map((section) => (
                  <div key={section._id} className={`section-item ${activeSection?._id === section._id ? "active" : ""}`} onClick={() => handleSectionChange(section)}>
                    <div className="section-info">
                      <SectionLabel section={section} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Main Content */}
        <div className="attendance-main" ref={mainRef}>
          {activeSection ? (
            <>
              {/* Attendance Controls */}
              <div className="attendance-controls">
                <div className="attendance-controls-top">
                  <div className="date-selector">
                    <label htmlFor="attendance-date">Select Date</label>
                    <DatePicker
                      id="attendance-date"
                      selected={selectedDate}
                      onChange={handleDateChange}
                      onSelect={handleDateChange}
                      dateFormat="yyyy-MM-dd"
                      className="date-input"
                      dayClassName={dayClassName}
                      highlightDates={markedDates.map((dateStr) => {
                        const [year, month, day] = dateStr.split("-");
                        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
                      })}
                      maxDate={new Date()}
                      filterDate={(date) => date <= new Date() && !closedOn(closed.days, getDateKey(date))}
                      renderDayContents={(number, date) => {
                        const day = date && closedOn(closed.days, getDateKey(date));
                        return <span title={day ? describeDay(day) : undefined}>{number}</span>;
                      }}
                    >
                      {recentClosed.length > 0 && (
                        <ul className="att-closed-list">
                          {recentClosed.map((day) => <li key={day._id}><strong>{describeDay(day)}</strong> {periodLabel(day)}</li>)}
                        </ul>
                      )}
                    </DatePicker>
                    <div className="date-legend">
                      <span className="legend-dot"></span>
                      <span className="legend-text">Dates with marked attendance</span>
                    </div>
                  </div>

                  {!closedToday && (
                  <div className="quick-actions quick-actions-top">
                    <span className="quick-actions-label quick-actions-title"></span>
                    <div className="slot-inline-group quick-action-buttons">
                      <button className="btn-quick present" onClick={markAllPresent} disabled={rosterLoading}>
                        Mark All Present
                      </button>
                      <button className="btn-quick absent" onClick={markAllAbsent} disabled={rosterLoading}>
                        Mark All Absent
                      </button>
                      <button className="btn-quick clear" onClick={clearAll} disabled={rosterLoading}>
                        Clear All
                      </button>
                    </div>
                  </div>
                  )}
                </div>

                {!closedToday && (
                <div className="slotbar">
                  <div className="slotbar-row">
                    <span className="slotbar-label">Slot</span>
                    <div className="slotbar-pills" role="group" aria-label="Attendance slots">
                      {slotNumbersForDisplay.map((slotNumber) => (
                        <button
                          key={slotNumber}
                          type="button"
                          className={`slotbar-pill ${selectedSlotNumber === slotNumber ? "is-on" : ""}`}
                          aria-pressed={selectedSlotNumber === slotNumber}
                          onClick={() => handleSlotChange(slotNumber)}
                        >
                          S{slotNumber}
                        </button>
                      ))}
                      <button type="button" className="slotbar-pill slotbar-add" onClick={addNewSlot} title="Add another slot for this date">+ Slot</button>
                    </div>
                    <button type="button" className="slotbar-toggle" onClick={() => setShowSlotOptions((open) => !open)} aria-expanded={showSlotOptions} aria-controls="slot-options">
                      Options <span aria-hidden="true">{showSlotOptions ? "▴" : "▾"}</span>
                    </button>
                  </div>

                  {showSlotOptions && (
                    <div className="slotbar-options" id="slot-options">
                      <div className="slotbar-field">
                        <label htmlFor="slot-duration">Duration</label>
                        <div className="slotbar-input">
                          <input id="slot-duration" type="number" min="1" value={slotDurationMinutes} onChange={(e) => setSlotDurationMinutes(Number(e.target.value) || 75)} />
                          <span>min</span>
                        </div>
                      </div>
                      <div className="slotbar-field slotbar-copy">
                        <label htmlFor="slot-copy-from">Copy attendance from</label>
                        <div className="slotbar-input">
                          <select id="slot-copy-from" value={copyFromSlotNumber} onChange={(e) => setCopyFromSlotNumber(e.target.value)} disabled={availableSourceSlots.length === 0} title="Copy attendance from another slot">
                            <option value="" disabled>{availableSourceSlots.length === 0 ? "No other slot yet" : "Choose a slot"}</option>
                            {availableSourceSlots.map((slotNumber) => <option key={slotNumber} value={slotNumber}>Slot {slotNumber}</option>)}
                          </select>
                          <button type="button" className="slotbar-btn" onClick={copyAttendanceFromSlot} disabled={!copyFromSlotNumber || availableSourceSlots.length === 0 || Boolean(slotBusy)}><BusyLabel busy={slotBusy === "copy"} busyText="Copying…" idle={`Copy to S${selectedSlotNumber}`} /></button>
                        </div>
                      </div>
                      <button type="button" className="slotbar-btn slotbar-danger" onClick={deleteSelectedSlot} disabled={Boolean(slotBusy)}><BusyLabel busy={slotBusy === "delete"} busyText="Deleting…" idle={`Delete S${selectedSlotNumber}`} /></button>
                    </div>
                  )}
                </div>
                )}
              </div>

              {closedToday ? (
                <div className="att-closed-notice" role="status">{noticeFor(closedToday, getDateKey(selectedDate), todayKey())}</div>
              ) : (
              <>
              {/* Search and counts, in one row. Choosing a count shows only those students. */}
              <div className="roster-toolbar" ref={toolbarRef}>
                <div className="search-container">
                  <input
                    type="text"
                    placeholder="Search students by name or roll number..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="search-input"
                    aria-label="Search students"
                  />
                </div>
                <div className="attendance-stats" role="group" aria-label="Show students by attendance">
                  {[
                    ["", "Total", stats.total, "total"],
                    ["present", "Present", stats.present, "present"],
                    ["absent", "Absent", stats.absent, "absent"],
                    ["late", "Late", stats.late, "late"],
                    ["unmarked", "Unmarked", stats.unmarked, "unmarked"],
                  ].map(([key, label, count, tone]) => (
                    <button
                      key={label}
                      type="button"
                      className={`stat-card ${tone} ${statusFilter === key ? "is-on" : ""}`}
                      aria-pressed={statusFilter === key}
                      onClick={() => setStatusFilter(key === statusFilter ? "" : key)}
                      title={key ? `Show only ${label.toLowerCase()} students` : "Show everyone"}
                    >
                      <span className="stat-value">{rosterLoading ? <Skeleton width="1.4rem" /> : count}</span>
                      <span className="stat-label">{label}</span>
                    </button>
                  ))}
                </div>
                <div className="roster-save">
                  {hasUnsavedChanges && <span className="unsaved-indicator" role="status">Unsaved changes</span>}
                  <button className="btn btn-primary save-btn" onClick={saveAttendance} disabled={saving || loading || dateLoading}>
                    <BusyLabel busy={saving} busyText="Saving…" idle="Save Attendance" />
                  </button>
                </div>
              </div>

              {/* Students Table */}
              {rosterLoading && <span className="ld-sr" role="status" aria-live="polite">Loading attendance for {getDateKey(selectedDate)}…</span>}
              {loading ? (
                <RosterSkeleton rows={8} bare />
              ) : students.length === 0 ? (
                <div className="empty-state">
                  <p>No students enrolled in this course</p>
                </div>
              ) : filteredStudents.length === 0 ? (
                <div className="empty-state">
                  <p>{statusFilter ? `No ${statusFilter} students${searchQuery ? " match your search" : ""}.` : "No students found matching your search"}</p>
                </div>
              ) : (
                <div className="students-table-container">
                  <table className={`students-table ${rosterLoading ? "is-loading" : ""}`} aria-busy={rosterLoading || undefined}>
                    <thead>
                      <tr>
                        <th>Roll Number</th>
                        <th>Name</th>
                        <th>Attendance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStudents.map((student) => (
                        <tr key={student.id}>
                          <td className="roll-number">{student.rollNumber}</td>
                          <td className="student-name">{student.name}{student.suspended && <span className="tp-suspended" title="Suspended by the administration: can't sign in, keeps this course">Suspended</span>}</td>
                          <td className="attendance-actions-cell">
                            {rosterLoading ? (
                              <div className="attendance-actions" aria-hidden="true">
                                {[0, 1, 2].map((i) => <span key={i} className="ld-bar att-skel" />)}
                              </div>
                            ) : (
                            <div className="attendance-actions">
                              <button
                                onClick={() => handleAttendanceChange(student.id, "present")}
                                className={`attendance-btn present ${(attendanceData[student.id] || attendanceData[student.id?.toString()]) === "present" ? "active" : ""}`}
                                title="Present"
                              >
                                Present
                              </button>
                              <button
                                onClick={() => handleAttendanceChange(student.id, "absent")}
                                className={`attendance-btn absent ${(attendanceData[student.id] || attendanceData[student.id?.toString()]) === "absent" ? "active" : ""}`}
                                title="Absent"
                              >
                                Absent
                              </button>
                              <button
                                onClick={() => handleAttendanceChange(student.id, "late")}
                                className={`attendance-btn late ${(attendanceData[student.id] || attendanceData[student.id?.toString()]) === "late" ? "active" : ""}`}
                                title="Late"
                              >
                                Late
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              </>
              )}

            </>
          ) : (
            (loading || booting) && sections.length === 0 ? (
              <RosterSkeleton />
            ) : sections.length === 0 && error ? (
              <ErrorState message={error} onRetry={fetchSections} />
            ) : (
              <div className="empty-state">
                <p>{sections.length === 0
                  ? "No enrolled sections are available for the active semester. Your sections will appear here once the administrator enrolls students."
                  : "Please select a section to mark attendance"}</p>
              </div>
            )
          )}
        </div>
      </div>
      </div>
      {confirmDialog}
    </div>
  );
};

export default Attendance;
