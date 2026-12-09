import { Hono } from "hono";

import { requireAuth } from "../middleware/require-auth";
import { listGoogleCalendars } from "../services/calendars";
import { widgetErrorResponse } from "./widget-errors";

// Google カレンダー連携の API。ログインした人だけが使える
const googleCalendar = new Hono()
  .use(requireAuth)
  // 連携の状態と、選べる Google カレンダーの一覧を返す
  .get("/calendars", async (c) => {
    const result = await listGoogleCalendars(c.var.user.id);
    return result.ok
      ? c.json(result.value, 200)
      : widgetErrorResponse(c, result.error);
  });

export default googleCalendar;
