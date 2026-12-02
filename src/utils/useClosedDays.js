import { useCallback, useEffect, useState } from "react";
import axios from "axios";

// The university's holidays and exam days. If they cannot be loaded the page works as it did without them; the server
// still refuses attendance on a closed date.
const useClosedDays = (apiUrl) => {
  const [days, setDays] = useState([]);
  const reload = useCallback(async () => {
    try {
      const { data } = await axios.get(`${apiUrl}/api/closed-days`, { headers: { Authorization: `Bearer ${sessionStorage.getItem("token")}` } });
      setDays(Array.isArray(data?.days) ? data.days : []);
    } catch { /* keep what is known */ }
  }, [apiUrl]);
  useEffect(() => { reload(); }, [reload]);
  return { days, reload };
};

export default useClosedDays;
